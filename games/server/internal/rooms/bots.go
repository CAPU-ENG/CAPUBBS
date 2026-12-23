package rooms

import (
	"fmt"
	"net/http"
	"slices"
	"time"

	"capubbs/games/internal/dixit"
)

// Bots fill seats during local development so one person can try a whole
// match. They are off unless the service is started with bots enabled.

const (
	botNamePrefix = "机器人"
	botDelay      = 1200 * time.Millisecond
)

// botRevealWait is how long bots leave the reveal on screen before asking for
// the next turn. Tests shorten it.
var botRevealWait = 4 * time.Second

var botClues = []string{
	"远行", "旧梦", "逆光", "回声", "暗涌", "候鸟", "浮岛", "夜航",
	"错位", "引线", "余温", "折返", "无人区", "一半的答案", "风停之前",
}

func (r *Room) isBot(name string) bool {
	i := r.member(name)
	return i >= 0 && r.Members[i].Bot
}

func (r *Room) seatIsBot(seat int) bool {
	return r.Game != nil && seat >= 0 && seat < len(r.Game.Seats) && r.isBot(r.Game.Seats[seat].Username)
}

// nextBotName picks the lowest free 机器人N for this room.
func (r *Room) nextBotName() string {
	for n := 1; n <= dixit.MaxPlayers; n++ {
		name := fmt.Sprintf("%s%d", botNamePrefix, n)
		if r.member(name) < 0 {
			return name
		}
	}
	return fmt.Sprintf("%s%d", botNamePrefix, len(r.Members)+1)
}

func (r *Room) addBot(user string) error {
	if !r.mgr.allowBots {
		return errf(http.StatusForbidden, "未开启机器人")
	}
	if r.Host != user {
		return errNotHost
	}
	if r.Status != StatusLobby {
		return errNotLobby
	}
	if len(r.seatedPlayers()) >= dixit.MaxPlayers {
		return errf(http.StatusConflict, "座位已满")
	}
	name := r.nextBotName()
	if !r.takeSlot(name) {
		return errf(http.StatusConflict, "座位已满")
	}
	r.Members = append(r.Members, Member{Username: name, Role: RolePlayer, Bot: true})
	return nil
}

func (r *Room) removeBot(user, name string) error {
	if r.Host != user {
		return errNotHost
	}
	if r.Status != StatusLobby {
		return errNotLobby
	}
	i := r.member(name)
	if i < 0 || !r.Members[i].Bot {
		return errf(http.StatusBadRequest, "该机器人不在房间中")
	}
	r.Members = append(r.Members[:i], r.Members[i+1:]...)
	r.freeSlot(name)
	return nil
}

// humanCount reports how many real players are still in the room.
func (r *Room) humanCount() int {
	n := 0
	for _, m := range r.Members {
		if !m.Bot {
			n++
		}
	}
	return n
}

// botsPending reports whether the current phase is waiting on a bot.
func (r *Room) botsPending() bool {
	if r.Status != StatusPlaying || r.Paused || r.Game == nil || r.Game.Turn == nil {
		return false
	}
	g := r.Game
	switch g.Phase {
	case dixit.PhaseStory:
		return r.seatIsBot(g.Turn.Storyteller)
	case dixit.PhaseSubmit:
		for i := range g.Seats {
			if _, done := g.Turn.Submissions[i]; g.IsListener(i) && !done && r.seatIsBot(i) {
				return true
			}
		}
	case dixit.PhaseVote:
		for i := range g.Seats {
			if _, done := g.Turn.Votes[i]; g.IsListener(i) && !done && r.seatIsBot(i) {
				return true
			}
		}
	case dixit.PhaseReveal:
		for i, s := range g.Seats {
			if !s.Left && !g.Turn.Ready[i] && r.seatIsBot(i) {
				return true
			}
		}
	case dixit.PhaseEncore:
		for i := range g.Seats {
			if _, done := g.Turn.EncoreVotes[i]; g.IsListener(i) && !done && r.seatIsBot(i) {
				return true
			}
		}
	}
	return false
}

// scheduleBots arms the next bot move. Call it with the room locked, after
// settle has decided the phase.
func (r *Room) scheduleBots() {
	r.stopBotTimer()
	if !r.mgr.allowBots || !r.botsPending() {
		return
	}
	gen := r.timerGen
	delay := botDelay
	if r.Game.Phase == dixit.PhaseReveal {
		delay = botRevealWait
	}
	r.botTimer = time.AfterFunc(delay, func() { r.playBots(gen) })
}

func (r *Room) stopBotTimer() {
	if r.botTimer != nil {
		r.botTimer.Stop()
		r.botTimer = nil
	}
}

func (r *Room) playBots(gen int) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.dissolved || gen != r.timerGen || !r.botsPending() {
		return
	}
	g := r.Game
	switch g.Phase {
	case dixit.PhaseStory:
		seat := g.Turn.Storyteller
		hand := g.Seats[seat].Hand
		card := hand[r.rng.IntN(len(hand))]
		_ = g.Story(seat, card, botClues[r.rng.IntN(len(botClues))])
	case dixit.PhaseSubmit:
		for i := range g.Seats {
			if _, done := g.Turn.Submissions[i]; !g.IsListener(i) || done || !r.seatIsBot(i) {
				continue
			}
			hand := slices.Clone(g.Seats[i].Hand)
			r.rng.Shuffle(len(hand), func(a, b int) { hand[a], hand[b] = hand[b], hand[a] })
			if n := g.CardsPerListener(); len(hand) >= n {
				_ = g.Submit(i, hand[:n])
			}
		}
	case dixit.PhaseVote:
		for i := range g.Seats {
			if _, done := g.Turn.Votes[i]; !g.IsListener(i) || done || !r.seatIsBot(i) {
				continue
			}
			var options []string
			for _, tc := range g.Turn.Table {
				if tc.Owner != i {
					options = append(options, tc.Card)
				}
			}
			if len(options) == 0 {
				continue
			}
			r.rng.Shuffle(len(options), func(a, b int) { options[a], options[b] = options[b], options[a] })
			votes := options[:1]
			// With two votes allowed a bot sometimes spends both.
			if g.MaxVotes() > 1 && len(options) > 1 && r.rng.IntN(2) == 0 {
				votes = options[:2]
			}
			_ = g.Vote(i, votes)
		}
	case dixit.PhaseReveal:
		// Bots never hold up the table, but give people a moment to look.
		for i, s := range g.Seats {
			if !s.Left && r.seatIsBot(i) {
				_ = g.ReadyNext(i)
			}
		}
	case dixit.PhaseEncore:
		for i := range g.Seats {
			if r.seatIsBot(i) {
				_ = g.VoteEncore(i, true)
			}
		}
	}
	r.lastActive = time.Now()
	r.settle()
	r.noteActivity("")
	r.save()
	r.broadcast()
}
