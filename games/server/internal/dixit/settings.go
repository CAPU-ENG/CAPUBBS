package dixit

import "fmt"

const (
	MinPlayers = 3
	MaxPlayers = 10

	// DoubleVoteMinPlayers is the table size from which the double-vote
	// extension may be enabled.
	DoubleVoteMinPlayers = 6

	MaxClueRunes = 60
)

// Settings are chosen by the host in the lobby and frozen when a match starts.
type Settings struct {
	HandSize int `json:"handSize"`
	Rounds   int `json:"rounds"`

	// ThreePlayerVariant lets every listener play two cards when exactly three
	// players are seated.
	ThreePlayerVariant bool `json:"threePlayerVariant"`

	// DoubleVote lets listeners vote for one or two cards when at least six
	// players are seated.
	DoubleVote bool `json:"doubleVote"`

	StorySeconds  int `json:"storySeconds"`
	SubmitSeconds int `json:"submitSeconds"`
	VoteSeconds   int `json:"voteSeconds"`
	RevealSeconds int `json:"revealSeconds"`
}

func DefaultSettings() Settings {
	return Settings{
		HandSize:           6,
		Rounds:             1,
		ThreePlayerVariant: true,
		DoubleVote:         false,
		StorySeconds:       120,
		SubmitSeconds:      90,
		VoteSeconds:        60,
		RevealSeconds:      30,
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
	if seats == 3 && s.ThreePlayerVariant {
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
