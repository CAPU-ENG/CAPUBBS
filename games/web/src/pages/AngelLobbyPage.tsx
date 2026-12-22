import type { Me } from '../api';
import RoomEntry from '../components/RoomEntry';
import { RuleSections } from '../components/RulesSheet';
import TopBar from '../components/TopBar';
import { ANGEL_RULES } from '../rules';

export default function AngelLobbyPage({ me }: { me: Me }) {
  return (
    <main className="page">
      <TopBar title="国王与天使" back="/games/" />
      <RoomEntry game="angel" me={me} />
      <section className="panel">
        <h2 className="panel-title">游戏规则</h2>
        <RuleSections sections={ANGEL_RULES} />
      </section>
    </main>
  );
}
