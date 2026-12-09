-- ==============================================================================
-- MÓDULO DE REPARTICIÓN DIARIA DE PERSONAL (COCINEROS Y MOZOS)
-- Soporta CRUD completo, cambio de rol (mozo <-> cocinero), teléfono, foto,
-- campos extensibles (extra_data JSONB) y repartición diaria por fecha/local.
-- ==============================================================================

-- 1. Tabla maestra de empleados (Cocineros y Mozos)
CREATE TABLE IF NOT EXISTS public.staff_members (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'mozo' CHECK (role IN ('cocinero', 'mozo')),
  phone TEXT DEFAULT '',
  photo_url TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT true,
  extra_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

ALTER TABLE public.staff_members ADD COLUMN IF NOT EXISTS phone TEXT DEFAULT '';
ALTER TABLE public.staff_members ADD COLUMN IF NOT EXISTS photo_url TEXT DEFAULT '';
ALTER TABLE public.staff_members ADD COLUMN IF NOT EXISTS notes TEXT DEFAULT '';
ALTER TABLE public.staff_members ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE public.staff_members ADD COLUMN IF NOT EXISTS extra_data JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.staff_members ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL;

CREATE INDEX IF NOT EXISTS idx_staff_members_role_active ON public.staff_members (role, is_active);

-- 2. Tabla de asignaciones diarias por fecha y local
-- Detecta automáticamente si public.locales.id es uuid o text para evitar error 42804
DO $$
DECLARE
  v_local_id_type TEXT;
BEGIN
  SELECT data_type INTO v_local_id_type
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'locales'
    AND column_name = 'id';

  IF v_local_id_type = 'uuid' THEN
    EXECUTE '
      CREATE TABLE IF NOT EXISTS public.staff_assignments (
        id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
        work_date DATE NOT NULL DEFAULT CURRENT_DATE,
        staff_id UUID NOT NULL REFERENCES public.staff_members(id) ON DELETE CASCADE,
        local_id UUID NOT NULL REFERENCES public.locales(id) ON DELETE CASCADE,
        assigned_role TEXT NOT NULL CHECK (assigned_role IN (''cocinero'', ''mozo'')),
        pos_x NUMERIC(5,2) NOT NULL DEFAULT 50,
        pos_y NUMERIC(5,2) NOT NULL DEFAULT 50,
        notes TEXT DEFAULT '''',
        created_at TIMESTAMPTZ DEFAULT timezone(''utc''::text, now()) NOT NULL,
        updated_at TIMESTAMPTZ DEFAULT timezone(''utc''::text, now()) NOT NULL,
        UNIQUE (work_date, staff_id)
      )';
  ELSE
    EXECUTE '
      CREATE TABLE IF NOT EXISTS public.staff_assignments (
        id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
        work_date DATE NOT NULL DEFAULT CURRENT_DATE,
        staff_id UUID NOT NULL REFERENCES public.staff_members(id) ON DELETE CASCADE,
        local_id TEXT NOT NULL REFERENCES public.locales(id) ON DELETE CASCADE,
        assigned_role TEXT NOT NULL CHECK (assigned_role IN (''cocinero'', ''mozo'')),
        pos_x NUMERIC(5,2) NOT NULL DEFAULT 50,
        pos_y NUMERIC(5,2) NOT NULL DEFAULT 50,
        notes TEXT DEFAULT '''',
        created_at TIMESTAMPTZ DEFAULT timezone(''utc''::text, now()) NOT NULL,
        updated_at TIMESTAMPTZ DEFAULT timezone(''utc''::text, now()) NOT NULL,
        UNIQUE (work_date, staff_id)
      )';
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_staff_assignments_work_date ON public.staff_assignments (work_date);
CREATE INDEX IF NOT EXISTS idx_staff_assignments_local_date ON public.staff_assignments (local_id, work_date);

-- 3. Habilitar Row Level Security (RLS)
-- Protección de privacidad (teléfonos, fotos y notas): acceso exclusivo para administradores autenticados
ALTER TABLE public.staff_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_assignments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "staff_members_admin_all" ON public.staff_members;
CREATE POLICY "staff_members_admin_all" ON public.staff_members
  FOR ALL
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "staff_assignments_admin_all" ON public.staff_assignments;
CREATE POLICY "staff_assignments_admin_all" ON public.staff_assignments
  FOR ALL
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 4. Habilitar Supabase Realtime para cambios en vivo durante el día
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = 'staff_members') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.staff_members;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = 'staff_assignments') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.staff_assignments;
  END IF;
END $$;

-- 5. Datos iniciales: 17 Mozos + 15 Cocineros (idempotente, solo inserta si la tabla está vacía)
INSERT INTO public.staff_members (name, role)
SELECT v.name, v.role
FROM (VALUES
  ('Colla', 'mozo'),
  ('Diego', 'mozo'),
  ('Antoni', 'mozo'),
  ('Grecia', 'mozo'),
  ('Astrid', 'mozo'),
  ('Kelly', 'mozo'),
  ('Gemelo 1', 'mozo'),
  ('Gemelo 2', 'mozo'),
  ('Tommy', 'mozo'),
  ('Prima de Tommy', 'mozo'),
  ('Alexa', 'mozo'),
  ('Treicy', 'mozo'),
  ('Shantal', 'mozo'),
  ('Nicolas', 'mozo'),
  ('Mishel', 'mozo'),
  ('Amiga de Antoni', 'mozo'),
  ('Adams', 'mozo'),
  ('José', 'cocinero'),
  ('Pepe', 'cocinero'),
  ('Luis', 'cocinero'),
  ('Rosa', 'cocinero'),
  ('Mateo', 'cocinero'),
  ('José D.', 'cocinero'),
  ('Carlos', 'cocinero'),
  ('María', 'cocinero'),
  ('Juan', 'cocinero'),
  ('Ana', 'cocinero'),
  ('Pedro', 'cocinero'),
  ('Lucía', 'cocinero'),
  ('Gabriel', 'cocinero'),
  ('Elena', 'cocinero'),
  ('Marco', 'cocinero')
) AS v(name, role)
WHERE NOT EXISTS (SELECT 1 FROM public.staff_members LIMIT 1);
