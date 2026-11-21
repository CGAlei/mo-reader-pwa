import { describe, expect, it } from 'vitest';
import { base64UrlEncode, buildDriveAuthorizationUrl, buildTokenRequest, pkceChallenge } from '../src/services/drive-auth';

describe('autorización de Google Drive', () => {
  it('calcula el code_challenge S256 del vector de RFC 7636', async () => {
    await expect(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'))
      .resolves.toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('codifica base64url sin relleno ni caracteres reservados', () => {
    expect(base64UrlEncode(new Uint8Array([0xfb, 0xff]))).toBe('-_8');
    expect(base64UrlEncode(new Uint8Array([0x66, 0x6f, 0x6f]))).toBe('Zm9v');
  });

  it('pide drive.file con acceso offline y PKCE', () => {
    const url = new URL(buildDriveAuthorizationUrl({
      clientId: '123-abc.apps.googleusercontent.com',
      redirectUri: 'http://localhost:5173/',
      challenge: 'retosha',
      state: 'estado',
    }));
    expect(`${url.origin}${url.pathname}`).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/drive.file');
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.get('prompt')).toBe('consent');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toBe('retosha');
    expect(url.searchParams.get('redirect_uri')).toBe('http://localhost:5173/');
    expect(url.searchParams.get('state')).toBe('estado');
  });

  it('envía el client_secret al canjear el código y al renovar', () => {
    const exchange = buildTokenRequest({
      clientId: '123-abc.apps.googleusercontent.com',
      clientSecret: 'GOCSPX-secreto',
      code: 'codigo',
      verifier: 'verificador',
      redirectUri: 'http://localhost:5173/',
    });
    expect(exchange.get('client_id')).toBe('123-abc.apps.googleusercontent.com');
    expect(exchange.get('client_secret')).toBe('GOCSPX-secreto');
    expect(exchange.get('grant_type')).toBe('authorization_code');
    expect(exchange.get('code')).toBe('codigo');
    expect(exchange.get('code_verifier')).toBe('verificador');
    expect(exchange.get('redirect_uri')).toBe('http://localhost:5173/');

    const refresh = buildTokenRequest({
      clientId: '123-abc.apps.googleusercontent.com',
      clientSecret: 'GOCSPX-secreto',
      refreshToken: 'refresh',
    });
    expect(refresh.get('client_secret')).toBe('GOCSPX-secreto');
    expect(refresh.get('grant_type')).toBe('refresh_token');
    expect(refresh.get('refresh_token')).toBe('refresh');
    expect(refresh.get('code')).toBeNull();
  });
});