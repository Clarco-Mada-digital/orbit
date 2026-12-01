import test from 'node:test';
import assert from 'node:assert/strict';
import { isAuthPopupUrl, popupNeedsOpener } from '../src/lib/popupOpener.js';

test('fournisseurs de connexion reconnus', () => {
  assert.ok(isAuthPopupUrl('https://accounts.google.com/o/oauth2/v2/auth?client_id=x'));
  assert.ok(isAuthPopupUrl('https://accounts.google.com/gsi/select?client_id=x'));
  assert.ok(isAuthPopupUrl('https://www.facebook.com/v18.0/dialog/oauth?client_id=1'));
  assert.ok(isAuthPopupUrl('https://appleid.apple.com/auth/authorize'));
  assert.ok(isAuthPopupUrl('https://login.microsoftonline.com/common/oauth2/v2.0/authorize'));
  assert.ok(isAuthPopupUrl('https://github.com/login/oauth/authorize'));
  assert.ok(isAuthPopupUrl('https://www.terabox.com/passport/login?redirect_uri=x'));
});

test('liens ordinaires non concernés', () => {
  assert.equal(isAuthPopupUrl('https://www.facebook.com/somepage'), false);
  assert.equal(isAuthPopupUrl('https://github.com/user/repo'), false);
  assert.equal(isAuthPopupUrl('https://example.com/blog/article'), false);
  assert.equal(isAuthPopupUrl('not a url'), false);
  assert.equal(isAuthPopupUrl('javascript:alert(1)'), false);
});

test('une vraie fenêtre demandée par la page garde son opener', () => {
  assert.ok(popupNeedsOpener('https://example.com/pay', 'new-window'));
  assert.equal(popupNeedsOpener('https://example.com/article', 'foreground-tab'), false);
  assert.ok(popupNeedsOpener('https://accounts.google.com/signin', 'foreground-tab'));
});
