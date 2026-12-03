import { VIDEO_QUALITIES, type VideoQuality } from '@/services/video-quality';

const CAMERA_STORAGE_KEY = 'openmeet:video-quality';
const SCREEN_STORAGE_KEY = 'openmeet:screen-quality';

export const VIDEO_QUALITY_OPTIONS: { value: VideoQuality; label: string; description: string }[] = [
  { value: 'auto', label: 'Auto', description: 'Starts at 720p and adapts to your connection' },
  { value: '360p', label: '360p', description: 'Data saver' },
  { value: '720p', label: '720p', description: 'HD' },
  { value: '1080p', label: '1080p', description: 'Full HD · needs a fast connection' },
];

/** A screen share also offers 4K, for sharing a 4K screen in full detail. */
export const SCREEN_QUALITY_OPTIONS: typeof VIDEO_QUALITY_OPTIONS = [
  ...VIDEO_QUALITY_OPTIONS,
  { value: '2160p', label: '4K', description: 'Ultra HD · needs a 4K screen and a very fast connection' },
];

function load(key: string): VideoQuality {
  try {
    const stored = localStorage.getItem(key);
    return VIDEO_QUALITIES.includes(stored as VideoQuality) ? (stored as VideoQuality) : 'auto';
  } catch {
    return 'auto';
  }
}

function save(key: string, quality: VideoQuality) {
  try {
    localStorage.setItem(key, quality);
  } catch {
    // A private window may block storage; the choice still applies to this call.
  }
}

/** The quality menu's current value: the chosen level, or Auto with the height it sends right now. */
export const qualityMenuLabel = (quality: VideoQuality, sentHeight: number | null) =>
  quality === 'auto' ? `Auto${sentHeight ? ` · ${sentHeight}p` : ''}` : quality === '2160p' ? '4K' : quality;

/** The viewer's last camera choice; unknown or unavailable storage means auto. */
export const loadVideoQuality = () => load(CAMERA_STORAGE_KEY);
export const saveVideoQuality = (quality: VideoQuality) => save(CAMERA_STORAGE_KEY, quality);
export const loadScreenQuality = () => load(SCREEN_STORAGE_KEY);
export const saveScreenQuality = (quality: VideoQuality) => save(SCREEN_STORAGE_KEY, quality);
