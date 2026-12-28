package gen

import "math/rand/v2"

// NewRand answers the same draws for the same seed. Draw only from slices: a map's order is random per run.
func NewRand(seed int64) *rand.Rand {
	return rand.New(rand.NewPCG(uint64(seed), 0))
}

func Pick[T any](r *rand.Rand, items []T) T {
	return items[r.IntN(len(items))]
}
