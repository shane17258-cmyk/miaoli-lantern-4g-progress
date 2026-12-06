/* 苗栗燈會｜PWA 安裝與 Service Worker 註冊 */
(() => {
  'use strict';

  const installCard = document.getElementById('installCard');
  const installBtn = document.getElementById('installPwaBtn');
  const installHint = document.getElementById('installHint');
  let deferredPrompt = null;

  function isStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches
      || window.matchMedia('(display-mode: fullscreen)').matches
      || window.navigator.standalone === true;
  }

  function isIos() {
    return /iphone|ipad|ipod/i.test(navigator.userAgent);
  }

  function showInstallCard(mode) {
    if (!installCard) return;
    installCard.hidden = false;
    if (installBtn) {
      installBtn.hidden = mode !== 'prompt';
      installBtn.textContent = '安裝';
    }
    if (installHint) {
      installHint.textContent = mode === 'ios'
        ? 'iPhone / iPad：Safari → 分享 → 加入主畫面'
        : '像 App 一樣全螢幕開啟，離線也能看最近資料。';
    }
  }

  function hideInstallCard() {
    if (installCard) installCard.hidden = true;
  }

  async function promptInstall() {
    if (!deferredPrompt) return;
    const prompt = deferredPrompt;
    deferredPrompt = null;
    prompt.prompt();
    try {
      const choice = await prompt.userChoice;
      if (choice && choice.outcome === 'accepted') hideInstallCard();
    } catch (err) {
      /* 使用者取消或瀏覽器不支援時忽略 */
    }
  }

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event;
    showInstallCard('prompt');
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    hideInstallCard();
  });

  if (installBtn) installBtn.addEventListener('click', promptInstall);

  if (isStandalone()) {
    hideInstallCard();
  } else if (isIos()) {
    showInstallCard('ios');
  }

  if ('serviceWorker' in navigator) {
    const secure = location.protocol === 'https:'
      || location.hostname === 'localhost'
      || location.hostname === '127.0.0.1';
    if (secure) {
      const register = () => {
        navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
          .catch((err) => console.warn('Service worker 註冊失敗：', err));
      };
      if (document.readyState === 'complete') register();
      else window.addEventListener('load', register, { once: true });
    }
  }
})();
