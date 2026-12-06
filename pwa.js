/* 苗栗燈會｜PWA 安裝提示與 Service Worker 註冊 */
(() => {
  'use strict';

  const installCard = document.getElementById('installCard');
  const installBtn = document.getElementById('installPwaBtn');
  const installHint = document.getElementById('installHint');
  const installBanner = document.getElementById('installBanner');
  const bannerBtn = document.getElementById('installBannerBtn');
  const bannerHint = document.getElementById('installBannerHint');
  const bannerClose = document.getElementById('installBannerClose');

  const DISMISS_KEY = 'miaoli.installBannerDismissed';
  let deferredPrompt = null;
  let installed = false;

  function isStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches
      || window.matchMedia('(display-mode: fullscreen)').matches
      || window.navigator.standalone === true;
  }

  function isIos() {
    return /iphone|ipad|ipod/i.test(navigator.userAgent);
  }

  function isMobile() {
    return window.matchMedia('(pointer: coarse)').matches || window.innerWidth <= 960;
  }

  function isDismissed() {
    try {
      return localStorage.getItem(DISMISS_KEY) === '1';
    } catch (err) {
      return false;
    }
  }

  function dismissBanner() {
    try {
      localStorage.setItem(DISMISS_KEY, '1');
    } catch (err) {
      /* 無痕模式可能無法寫入，忽略 */
    }
    if (installBanner) installBanner.hidden = true;
  }

  /* 沒有 beforeinstallprompt 的瀏覽器（例如 Samsung Internet）改用選單步驟。 */
  function manualHint() {
    const ua = navigator.userAgent;
    if (/SamsungBrowser/i.test(ua)) return 'Samsung Internet：選單 ⋮ → 加到主畫面';
    if (/EdgA|EdgiOS|Edg\//i.test(ua)) return 'Edge：選單 → 加到主畫面';
    if (/Firefox|FxiOS/i.test(ua)) return 'Firefox：選單 → 安裝／加到主畫面';
    if (isIos()) return 'Safari：分享 → 加入主畫面';
    if (/Android/i.test(ua)) return 'Chrome：選單 ⋮ → 安裝應用程式';
    return '瀏覽器選單 → 安裝應用程式／加到主畫面';
  }

  function hintText() {
    if (deferredPrompt) return '像 App 一樣全螢幕開啟，離線也能看最近資料。';
    return manualHint();
  }

  function hideInstallUI() {
    if (installCard) installCard.hidden = true;
    if (installBanner) installBanner.hidden = true;
  }

  function renderInstallUI() {
    if (isStandalone() || installed) {
      hideInstallUI();
      return;
    }

    const hint = hintText();
    const canPrompt = Boolean(deferredPrompt);

    if (installCard) {
      installCard.hidden = false;
      if (installBtn) {
        installBtn.hidden = !canPrompt;
        installBtn.textContent = '安裝';
      }
      if (installHint) installHint.textContent = hint;
    }

    if (installBanner) {
      installBanner.hidden = !isMobile() || isDismissed();
      if (bannerBtn) {
        bannerBtn.hidden = !canPrompt;
        bannerBtn.textContent = '安裝';
      }
      if (bannerHint) bannerHint.textContent = hint;
    }
  }

  async function promptInstall() {
    if (!deferredPrompt) return;
    const prompt = deferredPrompt;
    deferredPrompt = null;
    renderInstallUI();
    try {
      prompt.prompt();
      const choice = await prompt.userChoice;
      if (choice && choice.outcome === 'accepted') hideInstallUI();
    } catch (err) {
      /* 使用者取消或瀏覽器不支援時忽略 */
    }
  }

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event;
    renderInstallUI();
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    installed = true;
    hideInstallUI();
  });

  if (installBtn) installBtn.addEventListener('click', promptInstall);
  if (bannerBtn) bannerBtn.addEventListener('click', promptInstall);
  if (bannerClose) bannerClose.addEventListener('click', dismissBanner);

  renderInstallUI();
  window.addEventListener('resize', renderInstallUI);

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
