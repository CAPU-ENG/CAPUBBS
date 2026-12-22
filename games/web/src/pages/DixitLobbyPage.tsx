import type { Me } from '../api';
import GamePage from '../components/GamePage';
import { DIXIT_RULES } from '../rules';
import { useGameInfo } from '../useGameInfo';

export default function DixitLobbyPage({ me }: { me: Me }) {
  const { asset } = useGameInfo();
  return <GamePage game="dixit" title="只言片语" banner={asset('banner')} rules={DIXIT_RULES} me={me} />;
}
