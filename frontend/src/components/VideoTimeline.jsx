function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const wholeSeconds = Math.floor(seconds);
  const hours = Math.floor(wholeSeconds / 3600);
  const minutes = Math.floor((wholeSeconds % 3600) / 60);
  const remainder = wholeSeconds % 60;
  return hours
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`
    : `${minutes}:${String(remainder).padStart(2, "0")}`;
}

export default function VideoTimeline({
  currentTime = 0,
  duration = 0,
  bufferedEnd = 0,
  onSeek,
  className = "",
  disabled = false,
  showRemaining = true,
}) {
  const validDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const current = validDuration ? Math.min(Math.max(0, currentTime || 0), validDuration) : 0;
  const buffered = validDuration ? Math.min(Math.max(current, bufferedEnd || 0), validDuration) : 0;
  const remaining = Math.max(0, validDuration - current);

  return (
    <div className={`video-timeline ${className}`.trim()}>
      <input
        type="range"
        className="video-timeline-range"
        min="0"
        max={validDuration || 0}
        step="0.1"
        value={current}
        disabled={disabled || !validDuration}
        onChange={(event) => onSeek?.(Number(event.target.value))}
        aria-label="Video progress"
        aria-valuetext={`${formatTime(current)} of ${formatTime(validDuration)}`}
        style={{
          "--video-played": `${validDuration ? (current / validDuration) * 100 : 0}%`,
          "--video-buffered": `${validDuration ? (buffered / validDuration) * 100 : 0}%`,
        }}
      />
      <div className="video-timeline-labels" aria-live="off">
        <span>{formatTime(current)} / {formatTime(validDuration)}</span>
        {showRemaining && validDuration > 0 && <span>{formatTime(remaining)} remaining</span>}
      </div>
    </div>
  );
}
