// Autorización de Google Drive para una PWA local.
//
// Usamos un cliente OAuth de tipo «Desktop app»: es un cliente público (sin
// secreto) y Google permite el flujo de bucle local (loopback) en cualquier
// puerto de localhost, así que el mismo Client ID sirve para el equipo
// (localhost:5173) y para Android (SimpleHTTP en localhost:PUERTO).
//
// El scope `drive.file` solo permite ver y tocar archivos creados por esta app.
// Los archivos aparecen igualmente en la app de Drive del teléfono.
//
// El refresh token se guarda en localStorage de este origen. Quien pueda
// ejecutar código en este origen ya puede leer IndexedDB (palabras, audios,
// progreso), así que no añade una superficie nueva relevante; aun así, la
// conexión se puede revocar desde la interfaz o desde la cuenta de Google.

const SETTINGS_KEY = 'mo-reader-pwa:drive-settings:v1';
const TOKENS_KEY = 'mo-reader-pwa:drive-tokens:v1';
const PENDING_KEY = 'mo-reader-pwa:drive-pending:v1';
const ERROR_KEY = 'mo-reader-pwa:drive-auth-error:v1';

const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const REFRESH_MARGIN_MS = 60_000;

export interface DriveSettings {
  clientId: string;
  clientSecret: string;
  deviceName: string;
  autoUpload: boolean;
}

export interface DriveTokens {
  accessToken: string;
  accessTokenExpiresAt: number;
  refreshToken: string;
  folderId: string | null;
}

interface PendingAuthorization {
  clientId: string;
  clientSecret: string;
  verifier: string;
  state: string;
  redirectUri: string;
  createdAt: number;
}

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  error?: string;
  error_description?: string;
}

export type DriveAuthorizationResult =
  | { status: 'none' }
  | { status: 'connected' }
  | { status: 'error'; message: string };

/** Error de conexión que exige volver a autorizar en Google. */
export class DriveAuthError extends Error {
  readonly needsReconnect = true;

  constructor(message: string) {
    super(message);
    this.name = 'DriveAuthError';
  }
}

function readJson<T>(key: string): T | null {
  try {
    const raw = globalThis.localStorage?.getItem(key);
    return raw ? JSON.parse(raw) as T : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(value));
  } catch {
    /* almacenamiento no disponible */
  }
}

function removeKey(key: string): void {
  try {
    globalThis.localStorage?.removeItem(key);
  } catch {
    /* almacenamiento no disponible */
  }
}

export function defaultDeviceName(): string {
  const userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  if (/Android/i.test(userAgent)) return 'Android';
  if (/iPhone|iPad|iPod/i.test(userAgent)) return 'iPhone';
  if (/Windows/i.test(userAgent)) return 'Windows';
  if (/Macintosh|Mac OS X/i.test(userAgent)) return 'Mac';
  if (/Linux/i.test(userAgent)) return 'Linux';
  return 'Este equipo';
}

function normalizeDeviceName(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, 40) : defaultDeviceName();
}

export function getDriveSettings(): DriveSettings {
  const stored = readJson<Partial<DriveSettings>>(SETTINGS_KEY) ?? {};
  return {
    clientId: typeof stored.clientId === 'string' ? stored.clientId.trim() : '',
    clientSecret: typeof stored.clientSecret === 'string' ? stored.clientSecret.trim() : '',
    deviceName: normalizeDeviceName(stored.deviceName),
    autoUpload: stored.autoUpload !== false,
  };
}

export function saveDriveSettings(patch: Partial<DriveSettings>): DriveSettings {
  const current = getDriveSettings();
  const next: DriveSettings = {
    clientId: typeof patch.clientId === 'string' ? patch.clientId.trim() : current.clientId,
    clientSecret: typeof patch.clientSecret === 'string' ? patch.clientSecret.trim() : current.clientSecret,
    deviceName: patch.deviceName !== undefined ? normalizeDeviceName(patch.deviceName) : current.deviceName,
    autoUpload: typeof patch.autoUpload === 'boolean' ? patch.autoUpload : current.autoUpload,
  };
  writeJson(SETTINGS_KEY, next);
  return next;
}

export function getDriveTokens(): DriveTokens | null {
  const stored = readJson<Partial<DriveTokens>>(TOKENS_KEY);
  if (!stored || typeof stored.refreshToken !== 'string' || !stored.refreshToken) return null;
  return {
    accessToken: typeof stored.accessToken === 'string' ? stored.accessToken : '',
    accessTokenExpiresAt: typeof stored.accessTokenExpiresAt === 'number' ? stored.accessTokenExpiresAt : 0,
    refreshToken: stored.refreshToken,
    folderId: typeof stored.folderId === 'string' && stored.folderId ? stored.folderId : null,
  };
}

export function isDriveConnected(): boolean {
  return getDriveTokens() !== null;
}

export function setDriveFolderId(folderId: string | null): void {
  const tokens = getDriveTokens();
  if (!tokens) return;
  writeJson(TOKENS_KEY, { ...tokens, folderId: folderId || null });
}

export function getDriveAuthError(): string | null {
  try {
    return globalThis.localStorage?.getItem(ERROR_KEY) ?? null;
  } catch {
    return null;
  }
}

export function clearDriveAuthError(): void {
  removeKey(ERROR_KEY);
}

export function disconnectDrive(): void {
  // Solo se olvida el token de este dispositivo. No se llama al endpoint de
  // revocación de Google a propósito: revocar la concesión puede invalidar los
  // tokens del mismo usuario en los demás dispositivos y romper su sincronía.
  // Para revocar el acceso por completo: myaccount.google.com/permissions.
  removeKey(TOKENS_KEY);
  removeKey(PENDING_KEY);
}

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** RFC 7636 S256. Exportado para poder verificarlo con el vector de la norma. */
export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64UrlEncode(new Uint8Array(digest));
}

function randomVerifier(): string {
  return base64UrlEncode(crypto.getRandomValues(new Uint8Array(32)));
}

function redirectUri(): string {
  return `${location.origin}/`;
}

export function buildDriveAuthorizationUrl(input: { clientId: string; redirectUri: string; challenge: string; state: string }): string {
  const params = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    response_type: 'code',
    scope: DRIVE_SCOPE,
    access_type: 'offline',
    // Fuerza consentimiento para que Google emita siempre un refresh token.
    prompt: 'consent',
    code_challenge: input.challenge,
    code_challenge_method: 'S256',
    state: input.state,
  });
  return `${AUTHORIZE_URL}?${params.toString()}`;
}

/**
 * Cuerpo del canje de token. Google exige `client_secret` también en clientes
 * Desktop (aunque su documentación lo marque como opcional), así que se envía
 * siempre junto al Client ID; la protección real es PKCE + redirección local.
 */
export function buildTokenRequest(input: {
  clientId: string;
  clientSecret: string;
  code?: string;
  verifier?: string;
  redirectUri?: string;
  refreshToken?: string;
}): URLSearchParams {
  const body = new URLSearchParams({ client_id: input.clientId, client_secret: input.clientSecret });
  if (input.refreshToken) {
    body.set('grant_type', 'refresh_token');
    body.set('refresh_token', input.refreshToken);
    return body;
  }
  body.set('grant_type', 'authorization_code');
  if (input.code) body.set('code', input.code);
  if (input.verifier) body.set('code_verifier', input.verifier);
  if (input.redirectUri) body.set('redirect_uri', input.redirectUri);
  return body;
}

export async function beginDriveAuthorization(): Promise<void> {
  const { clientId, clientSecret } = getDriveSettings();
  if (!clientId) throw new Error('Falta el Client ID de Google. Créalo en Google Cloud y pégalo aquí.');
  if (!clientSecret) throw new Error('Falta el Client secret de Google. Cópialo también desde Clients y pégalo aquí.');
  if (location.protocol !== 'http:' && location.protocol !== 'https:') {
    throw new Error('Google Drive necesita que la app se abra desde http://localhost, no como archivo.');
  }
  const verifier = randomVerifier();
  const challenge = await pkceChallenge(verifier);
  const state = base64UrlEncode(crypto.getRandomValues(new Uint8Array(16)));
  const pending: PendingAuthorization = { clientId, clientSecret, verifier, state, redirectUri: redirectUri(), createdAt: Date.now() };
  writeJson(PENDING_KEY, pending);
  location.assign(buildDriveAuthorizationUrl({ clientId, redirectUri: pending.redirectUri, challenge, state }));
}

function stripAuthParams(url: URL): void {
  for (const name of ['code', 'state', 'error', 'error_description', 'scope', 'authuser', 'prompt', 'hd', 'iss']) {
    url.searchParams.delete(name);
  }
  const clean = `${url.pathname}${url.search}${url.hash}`;
  try {
    history.replaceState(history.state, '', clean);
  } catch {
    /* historial no disponible */
  }
}

/**
 * Completa el flujo OAuth si la URL trae `code`/`error`. Se llama al arrancar
 * la app; nunca lanza: deja el error en localStorage para que Ajustes lo muestre.
 */
export async function completeDriveAuthorization(): Promise<DriveAuthorizationResult> {
  if (typeof location === 'undefined') return { status: 'none' };
  const url = new URL(location.href);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const error = url.searchParams.get('error');
  if (!code && !error) return { status: 'none' };

  const pending = readJson<PendingAuthorization>(PENDING_KEY);
  stripAuthParams(url);

  const fail = (message: string): DriveAuthorizationResult => {
    removeKey(PENDING_KEY);
    writeJson(ERROR_KEY, message);
    return { status: 'error', message };
  };

  if (error) return fail(error === 'access_denied' ? 'Cancelaste la autorización de Google Drive.' : `Google rechazó la conexión (${error}).`);
  if (!code) return fail('Google no devolvió un código de autorización.');
  if (!pending) return fail('La autorización llegó sin el estado guardado. Vuelve a conectar desde Ajustes.');
  if (pending.state !== state) return fail('El estado de la autorización no coincide. Vuelve a conectar desde Ajustes.');
  if (Date.now() - pending.createdAt > 15 * 60_000) return fail('La autorización tardó demasiado. Vuelve a conectar desde Ajustes.');

  try {
    const body = buildTokenRequest({
      clientId: pending.clientId,
      clientSecret: pending.clientSecret,
      code,
      verifier: pending.verifier,
      redirectUri: pending.redirectUri,
    });
    const response = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    const payload = await response.json().catch(() => ({})) as TokenResponse;
    if (!response.ok) {
      return fail(`Google no aceptó la autorización: ${payload.error_description ?? payload.error ?? response.status}.`);
    }
    if (!payload.access_token || !payload.refresh_token) {
      return fail('Google no devolvió un acceso permanente. Vuelve a conectar y acepta el consentimiento.');
    }
    writeJson(TOKENS_KEY, {
      accessToken: payload.access_token,
      accessTokenExpiresAt: Date.now() + (payload.expires_in ?? 3600) * 1000,
      refreshToken: payload.refresh_token,
      folderId: null,
    } satisfies DriveTokens);
    removeKey(PENDING_KEY);
    clearDriveAuthError();
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('mo-reader:drive-auth', { detail: { status: 'connected' } }));
    return { status: 'connected' };
  } catch (reason) {
    return fail(reason instanceof Error ? `No se pudo completar la conexión: ${reason.message}` : 'No se pudo completar la conexión con Google Drive.');
  }
}

async function refreshAccessToken(force: boolean): Promise<string> {
  const tokens = getDriveTokens();
  if (!tokens) throw new DriveAuthError('Conecta Google Drive en Ajustes para usar los backups en la nube.');
  if (!force && tokens.accessToken && tokens.accessTokenExpiresAt > Date.now() + REFRESH_MARGIN_MS) return tokens.accessToken;

  const { clientId, clientSecret } = getDriveSettings();
  if (!clientId || !clientSecret) throw new DriveAuthError('Faltan el Client ID o el Client secret de Google en Ajustes. Vuelve a conectar.');

  let response: Response;
  try {
    response = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: buildTokenRequest({ clientId, clientSecret, refreshToken: tokens.refreshToken }),
    });
  } catch {
    throw new Error('No hay conexión con Google. Revisa internet e inténtalo de nuevo.');
  }
  const payload = await response.json().catch(() => ({})) as TokenResponse;
  if (!response.ok || !payload.access_token) {
    if (response.status === 400 || response.status === 401) {
      removeKey(TOKENS_KEY);
      throw new DriveAuthError('La autorización de Google Drive caducó o fue revocada. Vuelve a conectar.');
    }
    throw new Error(`Google no renovó el acceso: ${payload.error_description ?? payload.error ?? response.status}.`);
  }

  writeJson(TOKENS_KEY, {
    ...tokens,
    accessToken: payload.access_token,
    accessTokenExpiresAt: Date.now() + (payload.expires_in ?? 3600) * 1000,
    // Google puede rotar el refresh token; si no lo hace, conservamos el actual.
    refreshToken: payload.refresh_token ?? tokens.refreshToken,
  } satisfies DriveTokens);
  return payload.access_token;
}

/** fetch autenticado contra Google: renueva el token y reintenta una vez si expiró. */
export async function driveFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const send = async (token: string): Promise<Response> => {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    return fetch(input, { ...init, headers });
  };
  let token = await refreshAccessToken(false);
  let response = await send(token);
  if (response.status === 401) {
    token = await refreshAccessToken(true);
    response = await send(token);
  }
  return response;
}