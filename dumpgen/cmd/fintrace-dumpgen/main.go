// Command fintrace-dumpgen writes synthetic dumps, a subcommand per source format, each with the state Core
// should end in after importing it.
package main

import (
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"math/rand/v2"
	"os"
	"path/filepath"

	"github.com/fintrace-project/fintrace-tests/dumpgen/internal/gen"
	"github.com/fintrace-project/fintrace-tests/dumpgen/internal/mok"
)

func main() {
	os.Exit(run(os.Args[1:]))
}

func run(args []string) int {
	if len(args) == 0 || args[0] != "mok" {
		fmt.Fprintln(os.Stderr, "usage: fintrace-dumpgen mok --size S|M|L|XL|XXL|XXXL [--seed N] [--out DIR] [--force]")
		return 2
	}
	return runMok(args[1:])
}

func runMok(args []string) int {
	flags := flag.NewFlagSet("fintrace-dumpgen mok", flag.ContinueOnError)
	sizeName := flags.String("size", "", "S (6 months), M (1 year), L (5 years), or by the .mok file's share of the importer's upload limit: XL (75%), XXL (99%), XXXL (150%)")
	seed := flags.Int64("seed", 0, "a positive number that makes the dump reproducible; random when omitted")
	out := flags.String("out", "", "directory to write to; defaults to ../dumps/mok/<size>")
	force := flags.Bool("force", false, "replace a dump already in the directory")
	if err := flags.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return 0
		}
		return 2
	}
	fail := func(code int, err error) int {
		fmt.Fprintf(os.Stderr, "fintrace-dumpgen: %v\n", err)
		return code
	}
	if flags.NArg() > 0 {
		return fail(2, fmt.Errorf("unexpected argument %q", flags.Arg(0)))
	}
	size, err := gen.SizeByName(*sizeName)
	if err != nil {
		return fail(2, fmt.Errorf("--size: %w", err))
	}
	if *seed < 0 {
		return fail(2, errors.New("--seed must be positive"))
	}
	if *seed == 0 {
		*seed = 1 + rand.Int64N(999_999_999)
	}
	if *out == "" {
		*out = filepath.Join("..", "dumps", "mok", size.Name)
	}
	if !*force {
		if _, err := os.Stat(filepath.Join(*out, "dump.sql")); err == nil {
			return fail(1, fmt.Errorf("%s already holds a dump; pass --force to replace it, or another --out", *out))
		} else if !errors.Is(err, fs.ErrNotExist) {
			return fail(1, err)
		}
	}

	dump := mok.Generate(size, *seed)
	if err := dump.Write(*out); err != nil {
		return fail(1, err)
	}
	fmt.Printf("%s: seed %d, %d rows -> %s\n", size.Name, *seed, len(dump.Rows), *out)
	return 0
}
