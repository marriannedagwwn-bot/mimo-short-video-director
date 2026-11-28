const icons = {
  play: '<path d="m7 4 12 8-12 8z" fill="currentColor" stroke="none"/>',
  pause: '<path d="M8 5v14m8-14v14" stroke-width="3"/>',
  sound: '<path d="M3 9h4l5-4v14l-5-4H3zm13-1a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>',
  muted: '<path d="M3 9h4l5-4v14l-5-4H3zm13 0 5 6m0-6-5 6"/>',
  frame: '<path d="M3 8V4h4m10 0h4v4m0 8v4h-4M7 20H3v-4M7 9h2l1-2h4l1 2h2v7H7z"/><circle cx="12" cy="12" r="2"/>'
};

function glyph(name) {
  return `<svg data-glyph="${name}" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${icons[name]}</svg>`;
}

export function shotPlayerControls() {
  return `<div class="sc-player" role="group" aria-label="视频播放控件">
    <button type="button" data-player-play aria-label="播放" title="播放">${glyph("play")}${glyph("pause")}</button>
    <span data-player-time>0:00</span>
    <input type="range" data-player-seek aria-label="播放进度" min="0" max="0" value="0" step="0.1" disabled>
    <span data-player-duration>–:––</span>
    <button type="button" data-player-sound aria-label="静音" title="静音">${glyph("sound")}${glyph("muted")}</button>
    <button type="button" data-player-frame aria-label="保存当前帧" title="保存当前帧" disabled>${glyph("frame")}</button>
    <span class="sc-player-notice" role="status"></span>
  </div>`;
}

function clock(seconds) {
  const whole = Math.floor(seconds);
  return Math.floor(whole / 60) + ":" + String(whole % 60).padStart(2, "0");
}

export function playShotPreview(video) {
  void video.play().catch(() => {
    // Browser autoplay may require a gesture. The play button remains available.
  });
}

export function bindShotPlayer(frame, muted, onMuteChange) {
  const bar = frame.querySelector(".sc-player");
  if (!bar) return;
  const video = frame.querySelector("video");
  const button = bar.querySelector("[data-player-play]");
  const sound = bar.querySelector("[data-player-sound]");
  const seek = bar.querySelector("[data-player-seek]");
  const capture = bar.querySelector("[data-player-frame]");
  const elapsed = bar.querySelector("[data-player-time]");
  const total = bar.querySelector("[data-player-duration]");
  const notice = bar.querySelector(".sc-player-notice");
  video.muted = muted;

  function syncPlayback() {
    const playing = !video.paused && !video.ended;
    bar.classList.toggle("is-playing", playing);
    button.title = playing ? "暂停" : "播放";
    button.setAttribute("aria-label", button.title);
  }
  function syncSound() {
    bar.classList.toggle("is-muted", video.muted);
    sound.title = video.muted ? "取消静音" : "静音";
    sound.setAttribute("aria-label", sound.title);
  }
  function syncTime() {
    const duration = video.duration;
    const known = Number.isFinite(duration) && duration > 0;
    seek.disabled = !known;
    seek.max = known ? duration : 0;
    seek.value = video.currentTime;
    seek.style.setProperty("--played", (known ? video.currentTime / duration * 100 : 0) + "%");
    elapsed.textContent = clock(video.currentTime);
    total.textContent = known ? clock(duration) : "–:––";
    seek.setAttribute("aria-valuetext", elapsed.textContent + " / " + total.textContent);
    capture.disabled = video.readyState < 2 || !video.videoWidth;
  }
  for (const event of ["play", "pause", "ended"]) video.addEventListener(event, syncPlayback);
  for (const event of ["durationchange", "loadeddata", "timeupdate", "seeked"]) video.addEventListener(event, syncTime);
  video.addEventListener("volumechange", syncSound);
  video.addEventListener("error", () => { notice.textContent = "样片无法播放"; });
  button.addEventListener("click", () => {
    if (video.paused || video.ended) playShotPreview(video);
    else video.pause();
  });
  sound.addEventListener("click", () => {
    video.muted = !video.muted;
    onMuteChange(video.muted);
  });
  seek.addEventListener("input", () => {
    video.currentTime = seek.valueAsNumber;
    syncTime();
  });
  capture.addEventListener("click", () => {
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    try {
      canvas.getContext("2d").drawImage(video, 0, 0);
      const shotId = frame.closest("[data-sc-column]").dataset.scColumn;
      const filename = `${shotId}-${video.currentTime.toFixed(2)}s.png`;
      canvas.toBlob(blob => {
        if (!blob) { notice.textContent = "当前视频画面无法导出"; return; }
        const link = document.createElement("a");
        const url = URL.createObjectURL(blob);
        link.download = filename;
        link.href = url;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        notice.textContent = "";
      }, "image/png");
    } catch {
      notice.textContent = "当前视频画面无法导出";
    }
  });
  syncPlayback();
  syncSound();
  syncTime();
}
