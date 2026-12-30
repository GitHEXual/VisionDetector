import { useEffect, useRef } from "react";
import Hls from "hls.js";
import { appUrl } from "../api/prefix";

export type ArchiveSegment = {
  id: number | string;
  camera_id: string;
  started_at: number;
  ended_at: number;
  url?: string;
  mp4_url?: string;
  hls_url?: string;
  duration_sec?: number;
};

export function ArchiveVideo({
  segment,
  playing,
  speed,
  seekSec,
  onTime,
  muted = false,
}: {
  segment: ArchiveSegment;
  playing: boolean;
  speed: number;
  seekSec: number;
  onTime: (secondsFromStart: number) => void;
  muted?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const playingRef = useRef(playing);
  playingRef.current = playing;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const fileUrl = segment.url || segment.mp4_url;
    const hlsUrl = segment.hls_url;
    let hls: Hls | null = null;
    let disposed = false;
    let usedFile = false;

    const tryPlay = () => {
      if (disposed || !playingRef.current) return;
      void video.play().catch(() => undefined);
    };

    const playFile = () => {
      if (!fileUrl || disposed) return;
      usedFile = true;
      hls?.destroy();
      hls = null;
      video.src = appUrl(fileUrl);
      video.load();
    };

    const playHls = () => {
      if (!hlsUrl || disposed) {
        playFile();
        return;
      }
      usedFile = false;
      if (video.canPlayType("application/vnd.apple.mpegurl")) {
        video.src = appUrl(hlsUrl);
        return;
      }
      if (!Hls.isSupported()) {
        playFile();
        return;
      }
      hls = new Hls({ enableWorker: true });
      hls.loadSource(appUrl(hlsUrl));
      hls.attachMedia(video);
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal) return;
        playFile();
      });
    };

    if (fileUrl) playFile();
    else playHls();

    const onReady = () => tryPlay();
    const onError = () => {
      if (disposed) return;
      if (usedFile && hlsUrl) playHls();
    };
    video.addEventListener("loadeddata", onReady);
    video.addEventListener("error", onError);
    return () => {
      disposed = true;
      video.removeEventListener("loadeddata", onReady);
      video.removeEventListener("error", onError);
      hls?.destroy();
      video.removeAttribute("src");
      video.load();
    };
  }, [segment]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.playbackRate = speed;
    if (playing) void video.play().catch(() => undefined);
    else video.pause();
  }, [playing, speed, segment]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (Math.abs((video.currentTime || 0) - seekSec) > 0.6) {
      video.currentTime = Math.max(0, seekSec);
    }
  }, [seekSec, segment]);

  return (
    <video
      ref={videoRef}
      playsInline
      muted={muted}
      onTimeUpdate={(event) => onTime(event.currentTarget.currentTime)}
    />
  );
}
