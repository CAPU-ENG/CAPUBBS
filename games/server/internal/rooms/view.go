package rooms

import (
	"slices"
	"time"

	"capubbs/games/internal/cards"
	"capubbs/games/internal/dixit"
)

// View is what one viewer may see. Hidden information (other hands, which
// card belongs to whom before the reveal, the storyteller's card) never
// leaves the server.
type View struct {
	Code       string         `json:"code"`
	Game       string         `json:"game"`
	Host       string         `json:"host"`
	Status     Status         `json:"status"`
	You        YouView        `json:"you"`
	Slots      []SlotView     `json:"slots"`
	Members    []MemberView   `json:"members"`
	Settings   dixit.Settings `json:"settings"`
	DeckSize   int            `json:"deckSize"`
	AllowBots  bool           `json:"allowBots"`
	MinPlayers int            `json:"minPlayers"`
	MaxPlayers int            `json:"maxPlayers"`
	Match      *MatchView     `json:"match"`
	ServerNow  int64          `json:"serverNow"`
}

type YouView struct {
	Username string `json:"username"`
	Role     Role   `json:"role"`
	Seat     int    `json:"seat"`
	Slot     int    `json:"slot"`
}

// SlotView is one place at the table, empty or taken.
type SlotView struct {
	Slot     int    `json:"slot"`
	Username string `json:"username,omitempty"`
	Avatar   string `json:"avatar,omitempty"`
	Bot      bool   `json:"bot,omitempty"`
	Online   bool   `json:"online,omitempty"`
	Host     bool   `json:"host,omitempty"`
	You      bool   `json:"you,omitempty"`
	// Seat is the index into the running match, -1 when not playing.
	Seat int `json:"seat"`
}

type MemberView struct {
	Username string `json:"username"`
	Role     Role   `json:"role"`
	Online   bool   `json:"online"`
	Bot      bool   `json:"bot,omitempty"`
	Avatar   string `json:"avatar,omitempty"`
}

type SeatView struct {
	Username  string `json:"username"`
	Bot       bool   `json:"bot,omitempty"`
	Ready     bool   `json:"ready,omitempty"`
	Score     int    `json:"score"`
	Left      bool   `json:"left"`
	Online    bool   `json:"online"`
	Submitted bool   `json:"submitted"`
	Voted     bool   `json:"voted"`
	// EncoreVoted says that a listener answered, never what.
	EncoreVoted bool `json:"encoreVoted,omitempty"`
}

type TableView struct {
	Card    cards.Card `json:"card"`
	Mine    bool       `json:"mine"`
	Owner   *int       `json:"owner,omitempty"`
	Voters  []int      `json:"voters,omitempty"`
	IsStory bool       `json:"isStory,omitempty"`
}

type TurnView struct {
	Index       int         `json:"index"`
	Round       int         `json:"round"`
	Storyteller int         `json:"storyteller"`
	Clue        string      `json:"clue"`
	Outcome     string      `json:"outcome"`
	Deltas      []int       `json:"deltas"`
	Table       []TableView `json:"table"`
	Encore      string      `json:"encore,omitempty"`
}

type MatchView struct {
	TurnIndex        int         `json:"turnIndex"`
	TotalTurns       int         `json:"totalTurns"`
	LastTurn         bool        `json:"lastTurn"`
	Round            int         `json:"round"`
	TotalRounds      int         `json:"totalRounds"`
	Phase            dixit.Phase `json:"phase"`
	Paused           bool        `json:"paused"`
	Deadline         int64       `json:"deadline"`
	Remaining        int64       `json:"remaining"`
	Storyteller      int         `json:"storyteller"`
	Clue             string      `json:"clue"`
	CardsPerListener int         `json:"cardsPerListener"`
	MaxVotes         int         `json:"maxVotes"`
	Seats            []SeatView  `json:"seats"`
	// SeatSlots maps a match seat to the place number shown at the table.
	SeatSlots    []int            `json:"seatSlots"`
	Hand         []cards.Card     `json:"hand"`
	StoryCard    *cards.Card      `json:"storyCard,omitempty"`
	MySubmission []cards.Card     `json:"mySubmission"`
	MyVotes      []string         `json:"myVotes"`
	Table        []TableView      `json:"table"`
	Outcome      string           `json:"outcome,omitempty"`
	Deltas       []int            `json:"deltas,omitempty"`
	History      []TurnView       `json:"history"`
	Standings    []dixit.Standing `json:"standings"`
}

func (r *Room) view(user string) *View {
	v := &View{
		Code:       r.Code,
		Game:       GameID,
		Host:       r.Host,
		Status:     r.Status,
		You:        YouView{Username: user, Seat: -1, Slot: -1},
		Settings:   r.Settings,
		DeckSize:   r.mgr.deck.Len(),
		AllowBots:  r.mgr.allowBots,
		MinPlayers: dixit.MinPlayers,
		MaxPlayers: dixit.MaxPlayers,
		ServerNow:  time.Now().UnixMilli(),
	}
	for _, m := range r.Members {
		v.Members = append(v.Members, MemberView{Username: m.Username, Role: m.Role, Online: r.online(m.Username), Bot: m.Bot, Avatar: m.Avatar})
		if m.Username == user {
			v.You.Role = m.Role
		}
	}
	for slot, name := range r.Slots {
		sv := SlotView{Slot: slot, Seat: -1}
		if name != "" {
			sv.Username = name
			sv.Avatar = r.avatarOf(name)
			sv.Bot = r.isBot(name)
			sv.Online = r.online(name)
			sv.Host = name == r.Host
			sv.You = name == user
			if r.Game != nil {
				sv.Seat = r.Game.SeatOf(name)
			}
		}
		v.Slots = append(v.Slots, sv)
	}
	v.You.Slot = r.slotOf(user)
	if r.Game != nil {
		v.You.Seat = r.Game.SeatOf(user)
		v.Match = r.matchView(v.You.Seat)
	}
	return v
}

func (r *Room) avatarOf(name string) string {
	if i := r.member(name); i >= 0 {
		return r.Members[i].Avatar
	}
	return r.Avatars[name]
}

func (r *Room) revealedTable(table []dixit.TableCard, votes map[int][]string, storyCard string) []TableView {
	out := make([]TableView, 0, len(table))
	for _, tc := range table {
		owner := tc.Owner
		voters := []int{}
		for seat, vs := range votes {
			if slices.Contains(vs, tc.Card) {
				voters = append(voters, seat)
			}
		}
		slices.Sort(voters)
		out = append(out, TableView{
			Card:    r.mgr.deck.Card(tc.Card),
			Owner:   &owner,
			Voters:  voters,
			IsStory: tc.Card == storyCard,
		})
	}
	return out
}

func (r *Room) matchView(seat int) *MatchView {
	g := r.Game
	deck := r.mgr.deck
	mv := &MatchView{
		TurnIndex:        g.TurnIndex,
		TotalTurns:       g.TotalTurns,
		LastTurn:         g.LastTurn(),
		Round:            min(g.Round(), g.Settings.Rounds),
		TotalRounds:      g.Settings.Rounds,
		Phase:            g.Phase,
		Paused:           r.Paused,
		Storyteller:      -1,
		CardsPerListener: g.CardsPerListener(),
		MaxVotes:         g.MaxVotes(),
		SeatSlots:        make([]int, len(g.Seats)),
		Hand:             []cards.Card{},
		MySubmission:     []cards.Card{},
		MyVotes:          []string{},
		Table:            []TableView{},
		History:          []TurnView{},
		Standings:        g.Standings(),
	}
	if r.Paused {
		mv.Remaining = r.remaining.Milliseconds()
	} else if !r.deadline.IsZero() && r.Status == StatusPlaying {
		mv.Deadline = r.deadline.UnixMilli()
	}
	for i, s := range g.Seats {
		mv.SeatSlots[i] = r.slotOf(s.Username) + 1
	}
	t := g.Turn
	for i, s := range g.Seats {
		sv := SeatView{Username: s.Username, Bot: r.isBot(s.Username), Score: s.Score, Left: s.Left, Online: r.online(s.Username)}
		if t != nil {
			_, sv.Submitted = t.Submissions[i]
			_, sv.Voted = t.Votes[i]
			sv.Ready = t.Ready[i]
			_, sv.EncoreVoted = t.EncoreVotes[i]
		}
		mv.Seats = append(mv.Seats, sv)
	}
	if seat >= 0 {
		for _, c := range g.Seats[seat].Hand {
			mv.Hand = append(mv.Hand, deck.Card(c))
		}
	}
	if t != nil {
		mv.Storyteller = t.Storyteller
		mv.Clue = t.Clue
		if seat >= 0 {
			for _, c := range t.Submissions[seat] {
				mv.MySubmission = append(mv.MySubmission, deck.Card(c))
			}
			if vs, ok := t.Votes[seat]; ok {
				mv.MyVotes = vs
			}
		}
		if t.StoryCard != "" && (seat == t.Storyteller || g.Phase == dixit.PhaseReveal || g.Phase == dixit.PhaseEncore) {
			c := deck.Card(t.StoryCard)
			mv.StoryCard = &c
		}
		switch g.Phase {
		case dixit.PhaseVote:
			for _, tc := range t.Table {
				mv.Table = append(mv.Table, TableView{Card: deck.Card(tc.Card), Mine: seat >= 0 && tc.Owner == seat})
			}
		case dixit.PhaseReveal, dixit.PhaseEncore:
			mv.Table = r.revealedTable(t.Table, t.Votes, t.StoryCard)
			for i := range mv.Table {
				mv.Table[i].Mine = seat >= 0 && *mv.Table[i].Owner == seat
			}
			mv.Outcome = t.Outcome
			mv.Deltas = t.Deltas
		}
	}
	for _, h := range g.History {
		round := h.Round
		if round == 0 {
			round = h.Index/len(g.Seats) + 1
		}
		mv.History = append(mv.History, TurnView{
			Index:       h.Index,
			Round:       round,
			Storyteller: h.Storyteller,
			Clue:        h.Clue,
			Outcome:     h.Outcome,
			Deltas:      h.Deltas,
			Table:       r.revealedTable(h.Table, h.Votes, h.StoryCard),
			Encore:      h.Encore,
		})
	}
	return mv
}
