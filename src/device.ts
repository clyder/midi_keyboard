type Device = Pick<Navigator, 'userAgent' | 'maxTouchPoints'>;

/** An iPhone or iPad. Every browser there is built on Safari. An iPad says it is a Mac, but no Mac has a touch screen. */
export const isAppleMobile = ({ userAgent, maxTouchPoints }: Device) =>
  /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);

export const APPLE_MOBILE = typeof navigator !== 'undefined' && isAppleMobile(navigator);
export const ANDROID = typeof navigator !== 'undefined' && /Android/.test(navigator.userAgent);
