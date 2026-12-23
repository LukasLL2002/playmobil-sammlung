-- t70: Anleitung vorhanden / fehlt / keine Angabe (true / false / null)
-- Alte Spalte "anleitungen" und Bucket "anleitungen" bleiben erhalten (kein Datenverlust).
ALTER TABLE public.sets ADD COLUMN IF NOT EXISTS anleitung_vorhanden boolean;
ALTER TABLE public.teile ADD COLUMN IF NOT EXISTS anleitung_vorhanden boolean;
ALTER TABLE public.lego_sets ADD COLUMN IF NOT EXISTS anleitung_vorhanden boolean;
ALTER TABLE public.lego_teile ADD COLUMN IF NOT EXISTS anleitung_vorhanden boolean;
