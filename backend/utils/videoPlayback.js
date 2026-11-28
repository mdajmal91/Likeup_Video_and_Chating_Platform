export function getCloudinaryPlaybackUrl(source) {
  try {
    const url = new URL(source);
    if (url.hostname !== "res.cloudinary.com") return source;
    const marker = "/video/upload/";
    const index = url.pathname.indexOf(marker);
    if (index < 0) return source;
    const tail = url.pathname.slice(index + marker.length);
    if (/\bvc_h264\b/.test(tail)) return source;
    url.pathname = `${url.pathname.slice(0, index + marker.length)}vc_h264:high,ac_aac:128000,f_mp4/${tail}`;
    return url.toString();
  } catch {
    return source;
  }
}
