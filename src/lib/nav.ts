type NavFn = (to: string | number, opts?: { replace?: boolean }) => void;

let navigatorFn: NavFn | null = null;

export function setNavigator(fn: NavFn) {
  navigatorFn = fn;
}

export function navigateTo(to: string | number, opts?: { replace?: boolean }) {
  if (navigatorFn) navigatorFn(to, opts);
  else if (typeof to === 'string') window.location.assign(to);
}

export function goBack() {
  if (navigatorFn) navigatorFn(-1);
}

export function goForward() {
  if (navigatorFn) navigatorFn(1);
}
