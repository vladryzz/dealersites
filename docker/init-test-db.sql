CREATE DATABASE dealersites_test;
\connect dealersites_test
-- Test-database marker; tests refuse to truncate or migrate a server without it.
CREATE SCHEMA dealersites_guard;
CREATE TABLE dealersites_guard.test_marker (id int PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now());
INSERT INTO dealersites_guard.test_marker (id) VALUES (1);
