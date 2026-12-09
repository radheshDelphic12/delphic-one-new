// Phones: a strip of tabs that scrolls sideways gets a soft fade on the side that has more to show (the CSS is in styles/global.css).
// Any [role=tablist] is covered; one that draws its own hint carries data-own-fade.

const SELECTOR = '[role="tablist"]:not([data-own-fade])';

function mark(el) {
  const more = el.scrollWidth > el.clientWidth + 4;
  const right = more && el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
  const left = more && el.scrollLeft > 4;
  el.toggleAttribute('data-fade-right', right);
  el.toggleAttribute('data-fade-left', left);
}

/** Watches the page for tab strips and keeps their fades right. Returns a function that stops it. */
export function watchScrollFades(root = document.body) {
  let timer = null;
  const scan = () => root.querySelectorAll(SELECTOR).forEach(mark);
  const later = () => { clearTimeout(timer); timer = setTimeout(scan, 150); };
  const onScroll = (e) => { if (e.target instanceof Element && e.target.matches(SELECTOR)) mark(e.target); };
  const observer = new MutationObserver(later);
  observer.observe(root, { childList: true, subtree: true });
  root.addEventListener('scroll', onScroll, true);
  window.addEventListener('resize', later);
  scan();
  return () => {
    clearTimeout(timer);
    observer.disconnect();
    root.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('resize', later);
  };
}
