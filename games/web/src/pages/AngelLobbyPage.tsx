import type { Me } from '../api';
import angelBanner from '../assets/angel-banner.webp';
import GamePage from '../components/GamePage';
import { ANGEL_RULES } from '../rules';

export default function AngelLobbyPage({ me }: { me: Me }) {
  return <GamePage game="angel" title="国王与天使" banner={angelBanner} rules={ANGEL_RULES} me={me} />;
}
