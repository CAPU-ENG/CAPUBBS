package dixit

import "fmt"

const (
	MinPlayers = 3
	MaxPlayers = 10

	// DoubleVoteMinPlayers is the table size from which naming two cards may be
	// enabled, and above which it switches itself on.
	DoubleVoteMinPlayers = 6

	MaxClueRunes = 60

	// EncoreSeconds is how long listeners have to vote on an encore.
	EncoreSeconds = 30
)

// Settings are chosen by the host in the lobby and frozen when a match starts.
type Settings struct {
	HandSize int `json:"handSize"`
	Rounds   int `json:"rounds"`

	// TwoCards lets every listener play two cards. It only applies to a
	// three-player table, where one decoy each would barely hide anything.
	TwoCards bool `json:"twoCards"`

	// DoubleVote lets listeners name one or two cards. It needs at least six
	// players and turns itself on above six unless the host says otherwise.
	DoubleVote bool `json:"doubleVote"`

	// Encore lets a storyteller ask, after the reveal, to tell once more. Every
	// listener has to agree.
	Encore bool `json:"encore"`

	StorySeconds  int `json:"storySeconds"`
	SubmitSeconds int `json:"submitSeconds"`
	VoteSeconds   int `json:"voteSeconds"`
	RevealSeconds int `json:"revealSeconds"`
}

func DefaultSettings() Settings {
	return Settings{
		HandSize:      6,
		Rounds:        1,
		TwoCards:      false,
		DoubleVote:    false,
		StorySeconds:  120,
		SubmitSeconds: 90,
		VoteSeconds:   60,
		RevealSeconds: 60,
	}
}

func inRange(name string, v, lo, hi int) error {
	if v < lo || v > hi {
		return fmt.Errorf("%s 需在 %d 到 %d 之间", name, lo, hi)
	}
	return nil
}

func (s Settings) Validate() error {
	checks := []error{
		inRange("手牌数", s.HandSize, 4, 8),
		inRange("轮次", s.Rounds, 1, 5),
		inRange("说书时限", s.StorySeconds, 20, 600),
		inRange("出牌时限", s.SubmitSeconds, 15, 600),
		inRange("投票时限", s.VoteSeconds, 15, 600),
		inRange("揭晓时长", s.RevealSeconds, 5, 120),
	}
	for _, err := range checks {
		if err != nil {
			return err
		}
	}
	return nil
}

// CardsPerListener is how many cards each listener plays in a match of n seats.
func (s Settings) CardsPerListener(seats int) int {
	if seats == 3 && s.TwoCards {
		return 2
	}
	return 1
}

// MaxVotes is how many cards each listener may vote for in a match of n seats.
func (s Settings) MaxVotes(seats int) int {
	if seats >= DoubleVoteMinPlayers && s.DoubleVote {
		return 2
	}
	return 1
}

// RequiredDeck is the smallest deck that can keep every hand full for the
// whole match once the discard pile is reshuffled into the draw pile.
func (s Settings) RequiredDeck(seats int) int {
	return seats * s.HandSize
}
