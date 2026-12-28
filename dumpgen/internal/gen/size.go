package gen

import (
	"fmt"
	"time"
)

// Size is a dump's profile. Its dates are fixed and past, so the expected figures never drift.
type Size struct {
	Name       string
	Start, End time.Time
	MinPerDay  int
	MaxPerDay  int
	// Step scales the time between two entries, 5 to 60 of it, so that the busiest day ends before midnight.
	Step time.Duration
}

// Sizes holds every profile. The XL ones are set by the .mok file's share of the importer's 50 MiB upload limit, over ten years: about
// 75%, 99% and 150%, the last to be refused.
var Sizes = []Size{
	{Name: "S", Start: day(2024, 7, 1), End: day(2024, 12, 31), MinPerDay: 1, MaxPerDay: 3, Step: time.Minute},
	{Name: "M", Start: day(2024, 1, 1), End: day(2024, 12, 31), MinPerDay: 3, MaxPerDay: 5, Step: time.Minute},
	{Name: "L", Start: day(2020, 1, 1), End: day(2024, 12, 31), MinPerDay: 5, MaxPerDay: 10, Step: time.Minute},
	{Name: "XL", Start: day(2015, 1, 1), End: day(2024, 12, 31), MinPerDay: 103, MaxPerDay: 144, Step: 6 * time.Second},
	{Name: "XXL", Start: day(2015, 1, 1), End: day(2024, 12, 31), MinPerDay: 138, MaxPerDay: 188, Step: 4 * time.Second},
	{Name: "XXXL", Start: day(2015, 1, 1), End: day(2024, 12, 31), MinPerDay: 206, MaxPerDay: 287, Step: 3 * time.Second},
}

func SizeByName(name string) (Size, error) {
	for _, s := range Sizes {
		if s.Name == name {
			return s, nil
		}
	}
	return Size{}, fmt.Errorf("unknown size %q: S, M, L, XL, XXL or XXXL", name)
}

func day(year int, month time.Month, d int) time.Time {
	return time.Date(year, month, d, 0, 0, 0, 0, time.UTC)
}
