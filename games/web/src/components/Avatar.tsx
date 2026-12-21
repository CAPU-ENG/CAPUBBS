import { useGameInfo } from '../useGameInfo';

interface Props {
  username: string;
  avatar?: string;
  size?: number;
  bot?: boolean;
}

// Avatar shows the forum portrait, falling back to the first character of
// the ID. Relative paths are resolved against the forum origin in dev.
export default function Avatar({ username, avatar, size = 44, bot }: Props) {
  const { assetUrl } = useGameInfo();
  const src = avatar ? assetUrl(avatar) : '';
  const style = { width: size, height: size };

  if (bot) {
    return (
      <span className="avatar bot" style={style} aria-hidden="true">
        <svg viewBox="0 0 24 24" width={size * 0.56} height={size * 0.56} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <rect x="4" y="8" width="16" height="11" rx="3" />
          <path d="M12 8V4.5" />
          <circle cx="9" cy="13.5" r="1.1" fill="currentColor" stroke="none" />
          <circle cx="15" cy="13.5" r="1.1" fill="currentColor" stroke="none" />
        </svg>
      </span>
    );
  }
  if (!src) {
    return <span className="avatar" style={style} aria-hidden="true">{username.slice(0, 1)}</span>;
  }
  return <img className="avatar" style={style} src={src} alt="" loading="lazy" draggable={false} />;
}
