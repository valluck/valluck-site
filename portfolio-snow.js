import { mountPixelSnow } from './vendor/pixel-snow.js?v=shape-collisions';

// Pixel Snow by Andrey Anashkin; MIT, included in vendor/pixel-snow.LICENSE.txt.
window.portfolioReady.then(() => {
  const homeSwitch = document.querySelector('.home-switch');
  const intro = document.querySelector('.portfolio-intro');
  const snow = mountPixelSnow({
    cellSize: 2,
    density: 0.75,
    storm: 0.22,
    meltInterval: 4000,
    maxSettled: 8000,
    scroll: 'fixed',
    mobile: 'simple',
    zIndex: 900,
    selector: '.folder-back, .folder-front, .folder-preview:not([hidden]), .profile-card, .profile-player, .work-logo, .education-logo, .about-resume img, .home-switch, [data-snow-obstacle]',
  });
  let active;
  function sync() {
    const next = !homeSwitch.hidden && !intro.open;
    if (active === next) return;
    active = next;
    if (active) snow.resume();
    else snow.pause();
  }
  const observer = new MutationObserver(sync);
  observer.observe(homeSwitch, { attributes: true, attributeFilter: ['hidden'] });
  observer.observe(intro, { attributes: true, attributeFilter: ['open'] });
  sync();
});
