-- Anleitungen (PDF-Upload oder Original-Link) für Playmobil & LEGO
ALTER TABLE public.sets
  ADD COLUMN IF NOT EXISTS anleitungen jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.teile
  ADD COLUMN IF NOT EXISTS anleitungen jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.lego_sets
  ADD COLUMN IF NOT EXISTS anleitungen jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.lego_teile
  ADD COLUMN IF NOT EXISTS anleitungen jsonb NOT NULL DEFAULT '[]'::jsonb;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('anleitungen', 'anleitungen', false, 52428800, ARRAY['application/pdf'])
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = 52428800,
    allowed_mime_types = ARRAY['application/pdf'];

DROP POLICY IF EXISTS "Anleitungen lesen: eigene, geteilte oder Admin" ON storage.objects;
CREATE POLICY "Anleitungen lesen: eigene, geteilte oder Admin"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'anleitungen'
    AND (
      (storage.foldername(name))[1] = (SELECT auth.uid())::text
      OR (SELECT private.is_admin())
      OR (((storage.foldername(name))[1] || '/' || (storage.foldername(name))[2]) IN (SELECT private.storage_prefixes(false)))
    )
  );

DROP POLICY IF EXISTS "Anleitungen hochladen: eigene oder geteilte mit Schreibrecht" ON storage.objects;
CREATE POLICY "Anleitungen hochladen: eigene oder geteilte mit Schreibrecht"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'anleitungen'
    AND (
      (storage.foldername(name))[1] = (SELECT auth.uid())::text
      OR (((storage.foldername(name))[1] || '/' || (storage.foldername(name))[2]) IN (SELECT private.storage_prefixes(true)))
    )
  );

DROP POLICY IF EXISTS "Anleitungen ändern: eigene oder geteilte mit Schreibrecht" ON storage.objects;
CREATE POLICY "Anleitungen ändern: eigene oder geteilte mit Schreibrecht"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'anleitungen'
    AND (
      (storage.foldername(name))[1] = (SELECT auth.uid())::text
      OR (((storage.foldername(name))[1] || '/' || (storage.foldername(name))[2]) IN (SELECT private.storage_prefixes(true)))
    )
  )
  WITH CHECK (
    bucket_id = 'anleitungen'
    AND (
      (storage.foldername(name))[1] = (SELECT auth.uid())::text
      OR (((storage.foldername(name))[1] || '/' || (storage.foldername(name))[2]) IN (SELECT private.storage_prefixes(true)))
    )
  );

DROP POLICY IF EXISTS "Anleitungen löschen: eigene oder geteilte mit Schreibrecht" ON storage.objects;
CREATE POLICY "Anleitungen löschen: eigene oder geteilte mit Schreibrecht"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'anleitungen'
    AND (
      (storage.foldername(name))[1] = (SELECT auth.uid())::text
      OR (((storage.foldername(name))[1] || '/' || (storage.foldername(name))[2]) IN (SELECT private.storage_prefixes(true)))
    )
  );
