-- ═════════════════════════════════════════════════════════════════════════
-- Visitor Management System — Neon Database Migration
-- ═════════════════════════════════════════════════════════════════════════
-- Run this ONCE against your actual Neon database (the same one your
-- Backup.sql dump came from) before deploying routes/visitor.js.
--
-- How to run it:
--   psql "YOUR_NEON_DATABASE_URL" -f db/visitor_migration.sql
-- or paste its contents into the Neon SQL Editor in the Neon console.
--
-- This does NOT touch any existing table, and does NOT re-create anything
-- that already exists (every statement is guarded). It only ADDS:
--   1. Three new tables: visitor, visitor_log, visitor_blacklist
--   2. Their foreign keys, matching the same ON DELETE conventions your
--      existing tables already use (see employee, room_booking, etc.)
--   3. Seed rows in the EXISTING role_workforce_permission table for the
--      new "Visitor Management" feature — added directly here via SQL,
--      NOT by editing routes/roles.js.
-- ═════════════════════════════════════════════════════════════════════════

BEGIN;

-- ─────────────────────────────────────────────────────────────────────────
-- 1. visitor — the core table
-- ─────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.visitor (
    visitor_id            SERIAL PRIMARY KEY,
    first_name             character varying(100) NOT NULL,
    last_name               character varying(100),
    phone                   character varying(20) NOT NULL,
    email                   character varying(255),
    company_name            character varying(150),
    id_proof_type           character varying(50),
    id_proof_number         character varying(100),
    photo_url               text,
    vehicle_number          character varying(50),
    purpose_of_visit        text,
    host_employee_id        integer NOT NULL,
    building_id             integer,
    floor_id                integer,
    expected_arrival        timestamp with time zone NOT NULL,
    expected_departure      timestamp with time zone,
    actual_check_in         timestamp with time zone,
    actual_check_out        timestamp with time zone,
    status                  character varying(30) DEFAULT 'pending'::character varying NOT NULL,
    entry_type              character varying(20) DEFAULT 'pre_registered'::character varying NOT NULL,
    badge_number            character varying(50),
    approved_by             integer,
    approved_at             timestamp with time zone,
    rejection_reason        text,
    checked_in_by           integer,
    checked_out_by          integer,
    is_blacklisted          boolean DEFAULT false NOT NULL,
    notes                   text,
    created_at              timestamp with time zone DEFAULT now() NOT NULL,
    updated_at              timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT visitor_status_check CHECK (
        (status)::text = ANY ((ARRAY[
            'pending', 'approved', 'rejected',
            'checked_in', 'checked_out', 'cancelled'
        ])::text[])
    ),
    CONSTRAINT visitor_entry_type_check CHECK (
        (entry_type)::text = ANY ((ARRAY['pre_registered', 'walk_in'])::text[])
    )
);

ALTER TABLE public.visitor OWNER TO neondb_owner;

-- Foreign keys (same ON DELETE conventions as employee/room_booking/etc.)
DO $$ BEGIN
    ALTER TABLE ONLY public.visitor
        ADD CONSTRAINT visitor_host_employee_id_fkey
        FOREIGN KEY (host_employee_id) REFERENCES public.employee(employee_id) ON DELETE RESTRICT;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE ONLY public.visitor
        ADD CONSTRAINT visitor_building_id_fkey
        FOREIGN KEY (building_id) REFERENCES public.building(building_id) ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE ONLY public.visitor
        ADD CONSTRAINT visitor_floor_id_fkey
        FOREIGN KEY (floor_id) REFERENCES public.floor(floor_id) ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE ONLY public.visitor
        ADD CONSTRAINT visitor_approved_by_fkey
        FOREIGN KEY (approved_by) REFERENCES public.employee(employee_id) ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE ONLY public.visitor
        ADD CONSTRAINT visitor_checked_in_by_fkey
        FOREIGN KEY (checked_in_by) REFERENCES public.employee(employee_id) ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE ONLY public.visitor
        ADD CONSTRAINT visitor_checked_out_by_fkey
        FOREIGN KEY (checked_out_by) REFERENCES public.employee(employee_id) ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ─────────────────────────────────────────────────────────────────────────
-- 2. visitor_log — full audit trail per visitor
-- ─────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.visitor_log (
    log_id       SERIAL PRIMARY KEY,
    visitor_id   integer NOT NULL,
    action       character varying(30) NOT NULL,
    performed_by integer,
    remarks      text,
    created_at   timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT visitor_log_action_check CHECK (
        (action)::text = ANY ((ARRAY[
            'created', 'updated', 'approved', 'rejected',
            'checked_in', 'checked_out', 'cancelled'
        ])::text[])
    )
);

ALTER TABLE public.visitor_log OWNER TO neondb_owner;

DO $$ BEGIN
    ALTER TABLE ONLY public.visitor_log
        ADD CONSTRAINT visitor_log_visitor_id_fkey
        FOREIGN KEY (visitor_id) REFERENCES public.visitor(visitor_id) ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE ONLY public.visitor_log
        ADD CONSTRAINT visitor_log_performed_by_fkey
        FOREIGN KEY (performed_by) REFERENCES public.employee(employee_id) ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ─────────────────────────────────────────────────────────────────────────
-- 3. visitor_blacklist — security watch-list
-- ─────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.visitor_blacklist (
    blacklist_id     SERIAL PRIMARY KEY,
    full_name        character varying(150) NOT NULL,
    phone            character varying(20),
    id_proof_number  character varying(100),
    reason           text,
    blacklisted_by   integer,
    created_at       timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE public.visitor_blacklist OWNER TO neondb_owner;

DO $$ BEGIN
    ALTER TABLE ONLY public.visitor_blacklist
        ADD CONSTRAINT visitor_blacklist_blacklisted_by_fkey
        FOREIGN KEY (blacklisted_by) REFERENCES public.employee(employee_id) ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ─────────────────────────────────────────────────────────────────────────
-- 4. Seed RBAC defaults for the new "Visitor Management" feature
--    (inserted directly here — routes/roles.js is NOT modified)
-- ─────────────────────────────────────────────────────────────────────────
INSERT INTO public.role_workforce_permission (role_code, feature_name, can_read, can_write)
VALUES
    ('SA',  'Visitor Management', true,  true),
    ('PA',  'Visitor Management', true,  true),
    ('HR',  'Visitor Management', true,  true),
    ('SS',  'Visitor Management', true,  true),
    ('SM',  'Visitor Management', true,  true),
    ('BM',  'Visitor Management', true,  true),
    ('CEO', 'Visitor Management', true,  false),
    ('DM',  'Visitor Management', true,  false),
    ('EMP', 'Visitor Management', true,  false),
    ('MM',  'Visitor Management', false, false),
    ('MS',  'Visitor Management', false, false),
    ('IT',  'Visitor Management', false, false)
ON CONFLICT (role_code, feature_name) DO NOTHING;

COMMIT;

-- ═════════════════════════════════════════════════════════════════════════
-- Done. Verify with:
--   SELECT table_name FROM information_schema.tables
--   WHERE table_name IN ('visitor', 'visitor_log', 'visitor_blacklist');
--
--   SELECT * FROM role_workforce_permission WHERE feature_name = 'Visitor Management';
-- ═════════════════════════════════════════════════════════════════════════
