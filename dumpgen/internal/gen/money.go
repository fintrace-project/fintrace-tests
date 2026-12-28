package gen

import "fmt"

// Money is an amount in cents.
type Money int64

func Units(n int64) Money {
	return Money(n * 100)
}

// MarshalJSON writes a whole amount as an int and any other without trailing zeros, the mix the MOK app writes.
func (m Money) MarshalJSON() ([]byte, error) {
	sign, abs := "", int64(m)
	if abs < 0 {
		sign, abs = "-", -abs
	}
	units, cents := abs/100, abs%100
	switch {
	case cents == 0:
		return fmt.Appendf(nil, "%s%d", sign, units), nil
	case cents%10 == 0:
		return fmt.Appendf(nil, "%s%d.%d", sign, units, cents/10), nil
	default:
		return fmt.Appendf(nil, "%s%d.%02d", sign, units, cents), nil
	}
}
