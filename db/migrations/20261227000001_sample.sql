-- The tables of test/sample. They are not in the package: every service has its own migrations.
-- migrate:up
CREATE TABLE ping (id uuid PRIMARY KEY, version bigint NOT NULL);
CREATE TABLE ping_event (ping_id uuid NOT NULL, version bigint NOT NULL);

-- migrate:down
DROP TABLE ping_event;
DROP TABLE ping;
