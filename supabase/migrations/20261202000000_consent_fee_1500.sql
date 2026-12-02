-- Session fee changed from ₹1800 to ₹1500. Consent rows are immutable, so the
-- new wording is a new version; older registrations keep pointing at -01.
insert into public.consent_versions (version, content)
select 'KAP-CONSENT-2026-02',
       jsonb_set(content, '{fees,0}', to_jsonb('Standard Fee per Session is ₹1500/-.'::text))
from public.consent_versions
where version = 'KAP-CONSENT-2026-01';
