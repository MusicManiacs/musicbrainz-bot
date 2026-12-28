// Sesión de la cuenta del bot en un servidor de MusicBrainz: un contexto de
// Chromium propio, el login con usuario y contraseña en metabrainz.org, y
// "volver a loguearse" cuando la sesión vence.

export class LoginError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Garantiza un mínimo entre dos navegaciones a MusicBrainz (~1 pedido por segundo).
export class Throttle {
  constructor(intervalMs) {
    this.intervalMs = intervalMs;
    this.nextAt = 0;
  }

  async wait() {
    const delay = this.nextAt - Date.now();
    if (delay > 0) await sleep(delay);
    this.nextAt = Date.now() + this.intervalMs;
  }
}

export class Session {
  constructor({ browser, server, config, log, throttle, userAgent }) {
    this.browser = browser;
    this.server = server;
    this.config = config;
    this.log = log;
    this.throttle = throttle;
    this.userAgent = userAgent;
    this.page = null;
    this.loggedInAt = null;
    // Después de un login fallido: hasta cuándo no se intenta otro y con qué error se responde.
    this.blockedUntil = 0;
    this.blockedError = null;
    // Retry-After (ms) del último 429 que MusicBrainz respondió a una navegación, o null.
    this.rateLimit = null;
  }

  get loggedIn() {
    return this.loggedInAt !== null;
  }

  async open() {
    this.context = await this.browser.newContext({
      locale: 'en-US',
      userAgent: this.userAgent,
      viewport: { width: 1280, height: 1000 },
    });
    this.page = await this.context.newPage();
    this.page.on('response', (response) => {
      if (response.status() !== 429 || !response.request().isNavigationRequest()) return;
      const seconds = Number(response.headers()['retry-after']);
      this.rateLimit = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0;
    });
    this.page.setDefaultTimeout(this.config.navigationTimeoutMs);
  }

  async close() {
    await this.context?.close().catch(() => {});
    this.page = null;
    this.loggedInAt = null;
  }

  async navigate(url) {
    await this.throttle.wait();
    return this.page.goto(url, { waitUntil: 'domcontentloaded', timeout: this.config.navigationTimeoutMs });
  }

  isLoginRedirect() {
    const u = new URL(this.page.url());
    return u.origin === this.server.auth || (u.origin === this.server.mb && u.pathname === '/login');
  }

  // Nombre de la cuenta con sesión iniciada, leído del menú de la cabecera.
  async accountName() {
    const text = await this.page
      .locator('li.account > span.menu-header')
      .first()
      .textContent({ timeout: 3000 })
      .catch(() => null);
    return text ? text.replace(/[\s\u00a0]*▾\s*$/u, '').trim() : null;
  }

  // Un solo intento: si falla, los siguientes se rechazan sin tocar MusicBrainz hasta que pase
  // loginRetryMs (o el backoff del 429), con el mismo error.
  async login() {
    if (Date.now() < this.blockedUntil) throw this.blockedError;
    this.rateLimit = null;
    try {
      await this.attemptLogin();
    } catch (error) {
      const limited = this.rateLimit !== null;
      const wait = limited ? Math.max(this.rateLimit, this.config.rateLimitBackoffMs) : this.config.loginRetryMs;
      this.blockedUntil = Date.now() + wait;
      this.blockedError = limited
        ? new LoginError(
            'rate_limited',
            `MusicBrainz answered 429 Too Many Requests while logging in; not trying again until ${new Date(this.blockedUntil).toISOString()}`,
          )
        : error;
      this.log.warn('login failed', { server: this.server.name, code: this.blockedError.code ?? null, retry_at: new Date(this.blockedUntil).toISOString() });
      throw this.blockedError;
    }
  }

  // MusicBrainz respondió 429 a una página: nada de MusicBrainz hasta que pase el backoff.
  rateLimited() {
    const wait = Math.max(this.rateLimit ?? 0, this.config.rateLimitBackoffMs);
    this.blockedUntil = Date.now() + wait;
    this.blockedError = new LoginError(
      'rate_limited',
      `MusicBrainz answered 429 Too Many Requests; not trying again until ${new Date(this.blockedUntil).toISOString()}`,
    );
    this.log.warn('rate limited', { server: this.server.name, retry_at: new Date(this.blockedUntil).toISOString() });
    return this.blockedError;
  }

  async attemptLogin() {
    const { page, server, config } = this;
    this.loggedInAt = null;
    this.log.info('logging in', { server: server.name });

    await this.navigate(`${server.mb}/login`);
    if (this.isLoginRedirect()) {
      await page.locator('#username').fill(config.username);
      await page.locator('#password').fill(config.password);
      await page.locator('form button[type="submit"]').click();
      const back = await page
        .waitForURL((u) => u.origin === server.mb, { timeout: config.loginTimeoutMs, waitUntil: 'domcontentloaded' })
        .then(() => true, () => false);
      if (!back) {
        throw new LoginError('login_failed', 'MusicBrainz did not accept the bot credentials (or the login did not complete)');
      }
    }

    await this.navigate(`${server.mb}/`);
    const name = await this.accountName();
    if (!name) throw new LoginError('login_failed', 'the account menu was not found after logging in');
    if (name.toLowerCase() !== config.username.toLowerCase()) {
      throw new LoginError('account_mismatch', `logged in as "${name}", but MB_BOT_USERNAME is "${config.username}"`);
    }
    this.loggedInAt = Date.now();
    this.log.info('logged in', { server: server.name, account: name });
  }

  async ensure() {
    const maxAgeMs = this.config.loginMaxAgeHours * 3600 * 1000;
    if (!this.loggedIn || (maxAgeMs > 0 && Date.now() - this.loggedInAt > maxAgeMs)) await this.login();
  }

  // Abre una URL de MusicBrainz con la sesión; si la sesión venció, se loguea y reintenta una vez.
  async goto(url) {
    if (Date.now() < this.blockedUntil) throw this.blockedError;
    await this.ensure();
    await this.navigate(url);
    if (!this.isLoginRedirect()) return;
    this.log.warn('session expired, logging in again', { server: this.server.name });
    await this.login();
    await this.navigate(url);
    if (this.isLoginRedirect()) throw new LoginError('login_failed', 'MusicBrainz keeps redirecting to the login page');
  }
}
