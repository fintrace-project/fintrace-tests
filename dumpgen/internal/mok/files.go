package mok

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	_ "modernc.org/sqlite"
)

// schema starts the app's SQLite database; AUTOINCREMENT leaves sqlite_sequence at the last uid.
var schema = []string{
	"CREATE TABLE Chronicle(uid INTEGER PRIMARY KEY AUTOINCREMENT, badge INTEGER, type INTEGER, params TEXT);",
	"CREATE TABLE android_metadata (locale TEXT);",
	"INSERT INTO android_metadata VALUES ('en_US');",
}

// SQL is one statement per line, which the smoke suites' loader relies on.
func (d Dump) SQL() []byte {
	var b bytes.Buffer
	fmt.Fprintf(&b, "-- Synthetic MOK dump %s. Generated: fintrace-dumpgen mok --size %s --seed %d\n", d.Size.Name, d.Size.Name, d.Seed)
	for _, s := range schema {
		b.WriteString(s)
		b.WriteByte('\n')
	}
	for _, r := range d.Rows {
		fmt.Fprintf(&b, "INSERT INTO Chronicle VALUES (%d, %d, %d, '%s');\n",
			r.UID, r.Badge, r.Type, strings.ReplaceAll(r.Params, "'", "''"))
	}
	return b.Bytes()
}

// Write leaves dump.sql, expected.json and the binary <size>.mok in dir, all of this one dump.
func (d Dump) Write(dir string) error {
	expected, err := json.MarshalIndent(d.Expected, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	if err := d.writeMok(filepath.Join(dir, d.Size.Name+".mok")); err != nil {
		return fmt.Errorf("build the .mok file: %w", err)
	}
	if err := os.WriteFile(filepath.Join(dir, "dump.sql"), d.SQL(), 0o644); err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(dir, "expected.json"), append(expected, '\n'), 0o644)
}

// writeMok writes what the MOK app imports: its SQLite database under another extension.
func (d Dump) writeMok(path string) error {
	if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
		return err
	}
	db, err := sql.Open("sqlite", path)
	if err != nil {
		return err
	}
	defer db.Close()
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, s := range schema {
		if _, err := tx.Exec(s); err != nil {
			return err
		}
	}
	insert, err := tx.Prepare("INSERT INTO Chronicle VALUES (?, ?, ?, ?)")
	if err != nil {
		return err
	}
	defer insert.Close()
	for _, r := range d.Rows {
		if _, err := insert.Exec(r.UID, r.Badge, r.Type, r.Params); err != nil {
			return err
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	return db.Close()
}
