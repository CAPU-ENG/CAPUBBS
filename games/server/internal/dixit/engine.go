// Package dixit holds the rules of 只言片语. It is pure game state: no clocks,
// no I/O. The room layer drives timeouts and decides who is present.
package dixit

import (
	"errors"
	"fmt"
	"math/rand/v2"
	"slices"
	"strings"
	"unicode/utf8"
)

type Phase string

const (
	PhaseStory    Phase = "story"
	PhaseSubmit   Phase = "submit"
	PhaseVote     Phase = "vote"
	PhaseReveal   Phase = "reveal"
	PhaseEncore   Phase = "encore" // listeners vote on another turn for the storyteller
	PhaseFinished Phase = "finished"
)

var (
	ErrWrongPhase   = errors.New("当前阶段不能进行此操作")
	ErrNotYourTurn  = errors.New("现在不是你的操作")
	ErrNotInHand    = errors.New("这张牌不在你的手牌中")
	ErrAlreadyDone  = errors.New("你已经完成了本阶段操作")
	ErrCardCount    = errors.New("选择的牌数不正确")
	ErrOwnCard      = errors.New("不能投给自己的牌")
	ErrDuplicate    = errors.New("不能重复选择同一张牌")
	ErrNotOnTable   = errors.New("这张牌不在桌面上")
	ErrClueRequired = errors.New("请填写描述")
	ErrClueTooLong  = fmt.Errorf("描述不能超过 %d 个字", MaxClueRunes)
	ErrSeatLeft     = errors.New("你已退出本局")
	ErrEncoreOff    = errors.New("本局未开启加戏")
)

type Seat struct {
	Username string   `json:"username"`
	Score    int      `json:"score"`
	Hand     []string `json:"hand"`
	// Left marks a player who quit the match. Their score and hand are kept so
	// they can resume; they are skipped while away.
	Left bool `json:"left"`
}

type TableCard struct {
	Card  string `json:"card"`
	Owner int    `json:"owner"`
}

type Turn struct {
	Storyteller int    `json:"storyteller"`
	Clue        string `json:"clue"`
	StoryCard   string `json:"storyCard"`
	// Submissions and Votes are keyed by seat index.
	Submissions map[int][]string `json:"submissions"`
	Table       []TableCard      `json:"table"`
	Votes       map[int][]string `json:"votes"`
	// AutoPlayed lists seats whose action the server made on timeout.
	AutoPlayed []int `json:"autoPlayed"`
	// Ready marks the seats that have asked to move on from the reveal.
	Ready map[int]bool `json:"ready"`
	// EncoreVotes holds each listener's answer to an encore request.
	EncoreVotes map[int]bool `json:"encoreVotes,omitempty"`

	Deltas  []int  `json:"deltas,omitempty"`
	Outcome string `json:"outcome,omitempty"`
}

// Turn outcomes.
const (
	OutcomeNone    = "none"    // no listener found the storyteller's card
	OutcomeAll     = "all"     // every listener found it
	OutcomePartial = "partial" // some did
	OutcomeSkipped = "skipped" // storyteller absent or timed out
)

// Encore vote results.
const (
	EncoreApproved = "approved"
	EncoreRejected = "rejected"
)

// TurnRecord is the review log of a finished turn.
type TurnRecord struct {
	Index       int              `json:"index"`
	Storyteller int              `json:"storyteller"`
	Clue        string           `json:"clue"`
	StoryCard   string           `json:"storyCard"`
	Table       []TableCard      `json:"table"`
	Votes       map[int][]string `json:"votes"`
	Deltas      []int            `json:"deltas"`
	Outcome     string           `json:"outcome"`
	// Round is 0 in records saved before encores existed.
	Round int `json:"round,omitempty"`
	// Encore is the result of the encore vote, "" when none was held.
	Encore string `json:"encore,omitempty"`
}

type Game struct {
	Settings  Settings `json:"settings"`
	Seats     []Seat   `json:"seats"`
	Draw      []string `json:"draw"`
	Discard   []string `json:"discard"`
	StartSeat int      `json:"startSeat"`
	// TurnIndex counts every turn played, encores included; TotalTurns is the
	// planned number and never grows.
	TurnIndex  int `json:"turnIndex"`
	TotalTurns int `json:"totalTurns"`
	// ExtraTurns is how many encores have been granted.
	ExtraTurns int          `json:"extraTurns,omitempty"`
	Phase      Phase        `json:"phase"`
	Turn       *Turn        `json:"turn"`
	History    []TurnRecord `json:"history"`
}

// New deals a fresh match. Seat order follows players; the first storyteller
// is drawn at random.
func New(players []string, settings Settings, deck []string, rng *rand.Rand) (*Game, error) {
	if len(players) < MinPlayers || len(players) > MaxPlayers {
		return nil, fmt.Errorf("需要 %d 到 %d 名玩家", MinPlayers, MaxPlayers)
	}
	if err := settings.Validate(); err != nil {
		return nil, err
	}
	if need := settings.RequiredDeck(len(players)); len(deck) < need {
		return nil, fmt.Errorf("牌库只有 %d 张，当前设置至少需要 %d 张", len(deck), need)
	}
	draw := slices.Clone(deck)
	rng.Shuffle(len(draw), func(i, j int) { draw[i], draw[j] = draw[j], draw[i] })

	g := &Game{
		Settings:   settings,
		Draw:       draw,
		Discard:    []string{},
		StartSeat:  rng.IntN(len(players)),
		TotalTurns: settings.Rounds * len(players),
		History:    []TurnRecord{},
	}
	for _, name := range players {
		g.Seats = append(g.Seats, Seat{Username: name, Hand: []string{}})
	}
	for i := range g.Seats {
		g.refill(i, rng)
	}
	g.beginTurn()
	return g, nil
}

func (g *Game) SeatOf(username string) int {
	for i, s := range g.Seats {
		if s.Username == username {
			return i
		}
	}
	return -1
}

func (g *Game) ActiveCount() int {
	n := 0
	for _, s := range g.Seats {
		if !s.Left {
			n++
		}
	}
	return n
}

// slot is the current turn's place in the planned order. An encore shares the
// slot of the turn it follows, so it lengthens that round only.
func (g *Game) slot() int { return g.TurnIndex - g.ExtraTurns }

func (g *Game) Round() int { return g.slot()/len(g.Seats) + 1 }

// LastTurn reports whether the match ends after this turn, encores aside.
func (g *Game) LastTurn() bool { return g.slot()+1 >= g.TotalTurns }

// Decided reports whether the last turn is already scored, so that the match
// can end however few players are left.
func (g *Game) Decided() bool {
	return g.LastTurn() && (g.Phase == PhaseReveal || g.Phase == PhaseEncore)
}

func (g *Game) StorytellerFor(slot int) int {
	return (g.StartSeat + slot) % len(g.Seats)
}

func (g *Game) CardsPerListener() int { return g.Settings.CardsPerListener(len(g.Seats)) }
func (g *Game) MaxVotes() int         { return g.Settings.MaxVotes(len(g.Seats)) }

// IsListener reports whether seat takes part as a listener this turn.
func (g *Game) IsListener(seat int) bool {
	return g.Turn != nil && seat != g.Turn.Storyteller && !g.Seats[seat].Left
}

func (g *Game) beginTurn() {
	if g.slot() >= g.TotalTurns {
		g.Phase = PhaseFinished
		g.Turn = nil
		return
	}
	g.Phase = PhaseStory
	g.Turn = &Turn{
		Storyteller: g.StorytellerFor(g.slot()),
		Submissions: map[int][]string{},
		Votes:       map[int][]string{},
		AutoPlayed:  []int{},
		Ready:       map[int]bool{},
	}
}

// SkipAbsentStoryteller skips the current turn while its storyteller is away.
// It reports whether anything changed.
func (g *Game) SkipAbsentStoryteller() bool {
	changed := false
	for g.Phase == PhaseStory && g.Seats[g.Turn.Storyteller].Left {
		g.skipTurn()
		changed = true
	}
	return changed
}

// skipTurn abandons the current turn: played cards go back to their owners'
// hands and nobody scores.
func (g *Game) skipTurn() {
	t := g.Turn
	if t.StoryCard != "" {
		g.Seats[t.Storyteller].Hand = append(g.Seats[t.Storyteller].Hand, t.StoryCard)
	}
	for seat, cards := range t.Submissions {
		g.Seats[seat].Hand = append(g.Seats[seat].Hand, cards...)
	}
	g.History = append(g.History, TurnRecord{
		Index:       g.TurnIndex,
		Storyteller: t.Storyteller,
		Clue:        t.Clue,
		Table:       []TableCard{},
		Votes:       map[int][]string{},
		Deltas:      make([]int, len(g.Seats)),
		Outcome:     OutcomeSkipped,
		Round:       g.Round(),
	})
	g.TurnIndex++
	g.beginTurn()
}

func removeCard(hand []string, card string) ([]string, bool) {
	i := slices.Index(hand, card)
	if i < 0 {
		return hand, false
	}
	return slices.Delete(hand, i, i+1), true
}

func distinct(cards []string) bool {
	seen := map[string]bool{}
	for _, c := range cards {
		if seen[c] {
			return false
		}
		seen[c] = true
	}
	return true
}

func NormalizeClue(clue string) (string, error) {
	clue = strings.Join(strings.Fields(clue), " ")
	if clue == "" {
		return "", ErrClueRequired
	}
	if utf8.RuneCountInString(clue) > MaxClueRunes {
		return "", ErrClueTooLong
	}
	return clue, nil
}

// Story is the storyteller choosing a card and giving a clue.
func (g *Game) Story(seat int, card, clue string) error {
	if g.Phase != PhaseStory {
		return ErrWrongPhase
	}
	if seat != g.Turn.Storyteller {
		return ErrNotYourTurn
	}
	clue, err := NormalizeClue(clue)
	if err != nil {
		return err
	}
	hand, ok := removeCard(g.Seats[seat].Hand, card)
	if !ok {
		return ErrNotInHand
	}
	g.Seats[seat].Hand = hand
	g.Turn.StoryCard = card
	g.Turn.Clue = clue
	g.Phase = PhaseSubmit
	return nil
}

// StoryTimeout skips the turn of a storyteller who did not play in time.
func (g *Game) StoryTimeout() {
	if g.Phase == PhaseStory {
		g.skipTurn()
	}
}

// Submit is a listener playing their decoy card(s).
func (g *Game) Submit(seat int, cards []string) error {
	if g.Phase != PhaseSubmit {
		return ErrWrongPhase
	}
	if seat == g.Turn.Storyteller {
		return ErrNotYourTurn
	}
	if g.Seats[seat].Left {
		return ErrSeatLeft
	}
	if _, done := g.Turn.Submissions[seat]; done {
		return ErrAlreadyDone
	}
	if len(cards) != g.CardsPerListener() {
		return ErrCardCount
	}
	if !distinct(cards) {
		return ErrDuplicate
	}
	hand := slices.Clone(g.Seats[seat].Hand)
	for _, c := range cards {
		var ok bool
		if hand, ok = removeCard(hand, c); !ok {
			return ErrNotInHand
		}
	}
	g.Seats[seat].Hand = hand
	g.Turn.Submissions[seat] = slices.Clone(cards)
	return nil
}

func (g *Game) pendingSubmitters() []int {
	var out []int
	for i := range g.Seats {
		if _, done := g.Turn.Submissions[i]; g.IsListener(i) && !done {
			out = append(out, i)
		}
	}
	return out
}

// SubmitComplete reports whether every present listener has played.
func (g *Game) SubmitComplete() bool {
	return g.Phase == PhaseSubmit && len(g.pendingSubmitters()) == 0
}

// SubmitTimeout plays random cards for present listeners who did not act,
// then lays out the table.
func (g *Game) SubmitTimeout(rng *rand.Rand) {
	if g.Phase != PhaseSubmit {
		return
	}
	for _, seat := range g.pendingSubmitters() {
		hand := slices.Clone(g.Seats[seat].Hand)
		rng.Shuffle(len(hand), func(i, j int) { hand[i], hand[j] = hand[j], hand[i] })
		n := min(g.CardsPerListener(), len(hand))
		if g.Submit(seat, hand[:n]) == nil {
			g.Turn.AutoPlayed = append(g.Turn.AutoPlayed, seat)
		}
	}
	g.StartVoting(rng)
}

// StartVoting shuffles the played cards face up. With no decoys at all (every
// listener away) the turn is skipped.
func (g *Game) StartVoting(rng *rand.Rand) {
	if g.Phase != PhaseSubmit {
		return
	}
	if len(g.Turn.Submissions) == 0 {
		g.skipTurn()
		return
	}
	table := []TableCard{{Card: g.Turn.StoryCard, Owner: g.Turn.Storyteller}}
	for seat, cards := range g.Turn.Submissions {
		for _, c := range cards {
			table = append(table, TableCard{Card: c, Owner: seat})
		}
	}
	rng.Shuffle(len(table), func(i, j int) { table[i], table[j] = table[j], table[i] })
	g.Turn.Table = table
	g.Phase = PhaseVote
}

func (g *Game) tableOwner(card string) (int, bool) {
	for _, tc := range g.Turn.Table {
		if tc.Card == card {
			return tc.Owner, true
		}
	}
	return -1, false
}

// Vote is a listener picking the card(s) they believe are the storyteller's.
func (g *Game) Vote(seat int, cards []string) error {
	if g.Phase != PhaseVote {
		return ErrWrongPhase
	}
	if seat == g.Turn.Storyteller {
		return ErrNotYourTurn
	}
	if g.Seats[seat].Left {
		return ErrSeatLeft
	}
	if _, done := g.Turn.Votes[seat]; done {
		return ErrAlreadyDone
	}
	if len(cards) < 1 || len(cards) > g.MaxVotes() {
		return ErrCardCount
	}
	if !distinct(cards) {
		return ErrDuplicate
	}
	for _, c := range cards {
		owner, ok := g.tableOwner(c)
		if !ok {
			return ErrNotOnTable
		}
		if owner == seat {
			return ErrOwnCard
		}
	}
	g.Turn.Votes[seat] = slices.Clone(cards)
	return nil
}

func (g *Game) pendingVoters() []int {
	var out []int
	for i := range g.Seats {
		if _, done := g.Turn.Votes[i]; g.IsListener(i) && !done {
			out = append(out, i)
		}
	}
	return out
}

func (g *Game) VoteComplete() bool {
	return g.Phase == PhaseVote && len(g.pendingVoters()) == 0
}

// VoteTimeout casts one random legal vote for each present listener who did
// not vote, then scores the turn.
func (g *Game) VoteTimeout(rng *rand.Rand) {
	if g.Phase != PhaseVote {
		return
	}
	for _, seat := range g.pendingVoters() {
		var options []string
		for _, tc := range g.Turn.Table {
			if tc.Owner != seat {
				options = append(options, tc.Card)
			}
		}
		if len(options) == 0 {
			continue
		}
		if g.Vote(seat, []string{options[rng.IntN(len(options))]}) == nil {
			g.Turn.AutoPlayed = append(g.Turn.AutoPlayed, seat)
		}
	}
	g.Score()
}

// Score settles the turn and moves to the reveal phase.
func (g *Game) Score() {
	if g.Phase != PhaseVote {
		return
	}
	t := g.Turn
	t.Deltas = ScoreTurn(len(g.Seats), t.Storyteller, t.StoryCard, t.Table, t.Votes, g.MaxVotes())
	t.Outcome = outcomeOf(t.StoryCard, t.Votes)
	for i, d := range t.Deltas {
		g.Seats[i].Score += d
	}
	g.History = append(g.History, TurnRecord{
		Index:       g.TurnIndex,
		Storyteller: t.Storyteller,
		Clue:        t.Clue,
		StoryCard:   t.StoryCard,
		Table:       slices.Clone(t.Table),
		Votes:       t.Votes,
		Deltas:      slices.Clone(t.Deltas),
		Outcome:     t.Outcome,
		Round:       g.Round(),
	})
	g.Phase = PhaseReveal
}

func outcomeOf(storyCard string, votes map[int][]string) string {
	hits := 0
	for _, vs := range votes {
		if slices.Contains(vs, storyCard) {
			hits++
		}
	}
	switch {
	case hits == 0:
		return OutcomeNone
	case hits == len(votes):
		return OutcomeAll
	default:
		return OutcomePartial
	}
}

// ScoreTurn applies the scoring rules to one turn and returns each seat's gain.
//
//   - A listener finds the storyteller's card if any of their votes is on it.
//   - If nobody or everybody who voted finds it, every voter gets 2 and the
//     storyteller gets nothing.
//   - Otherwise the storyteller gets 3 and each finder gets 3; in double-vote
//     play a finder who used a single vote gets 5 instead.
//   - Every vote on a decoy gives its owner 1, in all cases.
func ScoreTurn(seats, storyteller int, storyCard string, table []TableCard, votes map[int][]string, maxVotes int) []int {
	deltas := make([]int, seats)
	owner := map[string]int{}
	for _, tc := range table {
		owner[tc.Card] = tc.Owner
	}

	switch outcomeOf(storyCard, votes) {
	case OutcomeNone, OutcomeAll:
		for seat := range votes {
			deltas[seat] += 2
		}
	default:
		deltas[storyteller] += 3
		for seat, vs := range votes {
			if !slices.Contains(vs, storyCard) {
				continue
			}
			if maxVotes > 1 && len(vs) == 1 {
				deltas[seat] += 5
			} else {
				deltas[seat] += 3
			}
		}
	}
	for _, vs := range votes {
		for _, c := range vs {
			if c == storyCard {
				continue
			}
			if o, ok := owner[c]; ok {
				deltas[o]++
			}
		}
	}
	return deltas
}

// draw takes the top card, reshuffling the discard pile when the draw pile is
// empty.
func (g *Game) draw(rng *rand.Rand) (string, bool) {
	if len(g.Draw) == 0 {
		if len(g.Discard) == 0 {
			return "", false
		}
		g.Draw = g.Discard
		g.Discard = []string{}
		rng.Shuffle(len(g.Draw), func(i, j int) { g.Draw[i], g.Draw[j] = g.Draw[j], g.Draw[i] })
	}
	card := g.Draw[len(g.Draw)-1]
	g.Draw = g.Draw[:len(g.Draw)-1]
	return card, true
}

func (g *Game) refill(seat int, rng *rand.Rand) {
	for len(g.Seats[seat].Hand) < g.Settings.HandSize {
		card, ok := g.draw(rng)
		if !ok {
			return
		}
		g.Seats[seat].Hand = append(g.Seats[seat].Hand, card)
	}
}

// ReadyNext records that a seat wants the next turn to begin.
func (g *Game) ReadyNext(seat int) error {
	if g.Phase != PhaseReveal {
		return ErrWrongPhase
	}
	if seat < 0 || seat >= len(g.Seats) || g.Seats[seat].Left {
		return ErrSeatLeft
	}
	if g.Turn.Ready == nil {
		g.Turn.Ready = map[int]bool{}
	}
	if g.Turn.Ready[seat] {
		return ErrAlreadyDone
	}
	g.Turn.Ready[seat] = true
	return nil
}

// AllReady reports whether every present player has asked to move on.
func (g *Game) AllReady() bool {
	if g.Phase != PhaseReveal {
		return false
	}
	for i, s := range g.Seats {
		if !s.Left && !g.Turn.Ready[i] {
			return false
		}
	}
	return true
}

// NextTurn ends the reveal: played cards are discarded, every hand is topped
// up and the next seat becomes storyteller.
func (g *Game) NextTurn(rng *rand.Rand) {
	if g.Phase != PhaseReveal {
		return
	}
	g.advance(false, rng)
}

// advance clears the table and begins the next turn, which is an encore of
// the same storyteller when one was granted.
func (g *Game) advance(encore bool, rng *rand.Rand) {
	for _, tc := range g.Turn.Table {
		g.Discard = append(g.Discard, tc.Card)
	}
	for i := range g.Seats {
		g.refill(i, rng)
	}
	g.TurnIndex++
	if encore {
		g.ExtraTurns++
	}
	g.beginTurn()
}

// RequestEncore is the storyteller asking, during the reveal, to tell again.
func (g *Game) RequestEncore(seat int) error {
	if !g.Settings.Encore {
		return ErrEncoreOff
	}
	if g.Phase != PhaseReveal {
		return ErrWrongPhase
	}
	if seat != g.Turn.Storyteller {
		return ErrNotYourTurn
	}
	if g.Seats[seat].Left {
		return ErrSeatLeft
	}
	g.Turn.EncoreVotes = map[int]bool{}
	g.Phase = PhaseEncore
	return nil
}

// VoteEncore is a listener answering an encore request.
func (g *Game) VoteEncore(seat int, agree bool) error {
	if g.Phase != PhaseEncore {
		return ErrWrongPhase
	}
	if seat == g.Turn.Storyteller {
		return ErrNotYourTurn
	}
	if g.Seats[seat].Left {
		return ErrSeatLeft
	}
	if _, done := g.Turn.EncoreVotes[seat]; done {
		return ErrAlreadyDone
	}
	if g.Turn.EncoreVotes == nil { // an empty map is not saved
		g.Turn.EncoreVotes = map[int]bool{}
	}
	g.Turn.EncoreVotes[seat] = agree
	return nil
}

// EncoreComplete reports whether every present listener has answered, or the
// storyteller has gone. One refusal does not cut the others short: they may
// still be looking at the table.
func (g *Game) EncoreComplete() bool {
	if g.Phase != PhaseEncore {
		return false
	}
	if g.Seats[g.Turn.Storyteller].Left {
		return true
	}
	for i := range g.Seats {
		if _, done := g.Turn.EncoreVotes[i]; g.IsListener(i) && !done {
			return false
		}
	}
	return true
}

// ResolveEncore ends the vote and begins the next turn. The encore needs a yes
// from every present listener, so a missing answer counts as a no, and enough
// players for another turn.
func (g *Game) ResolveEncore(rng *rand.Rand) {
	if g.Phase != PhaseEncore {
		return
	}
	approved := !g.Seats[g.Turn.Storyteller].Left && g.ActiveCount() >= MinPlayers
	for i := range g.Seats {
		if g.IsListener(i) && !g.Turn.EncoreVotes[i] {
			approved = false
		}
	}
	result := EncoreRejected
	if approved {
		result = EncoreApproved
	}
	g.History[len(g.History)-1].Encore = result
	g.advance(approved, rng)
}

// SetLeft marks a seat as away or back. A storyteller who leaves before the
// reveal forfeits the turn.
func (g *Game) SetLeft(seat int, left bool) {
	if seat < 0 || seat >= len(g.Seats) {
		return
	}
	g.Seats[seat].Left = left
	if !left || g.Turn == nil || seat != g.Turn.Storyteller {
		return
	}
	switch g.Phase {
	case PhaseStory, PhaseSubmit, PhaseVote:
		g.skipTurn()
	}
}

type Standing struct {
	Seat     int    `json:"seat"`
	Username string `json:"username"`
	Score    int    `json:"score"`
	Rank     int    `json:"rank"`
}

// Standings orders seats by score; equal scores share a rank (1, 1, 3).
func (g *Game) Standings() []Standing {
	out := make([]Standing, len(g.Seats))
	for i, s := range g.Seats {
		out[i] = Standing{Seat: i, Username: s.Username, Score: s.Score}
	}
	slices.SortStableFunc(out, func(a, b Standing) int { return b.Score - a.Score })
	for i := range out {
		if i > 0 && out[i].Score == out[i-1].Score {
			out[i].Rank = out[i-1].Rank
		} else {
			out[i].Rank = i + 1
		}
	}
	return out
}
