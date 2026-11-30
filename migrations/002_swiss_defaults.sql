-- Design refresh: Coillemore moves from burgundy to the muted olive accent and the new
-- starter questions. Only applies where the owner hasn't already changed them.
update properties
set branding = (branding - 'accent') || '{"primary": "#535E3E"}'::jsonb
where branding->>'primary' = '#7A2533';

update properties
set settings = settings || '{"starterPrompts": [{"label": "Where should we eat tonight?", "question": "Where should we eat tonight?", "action": "ideas_food"}, {"label": "What can we do today?", "question": "What can we do today?", "action": "ideas_today"}, {"label": "How does the heating work?", "question": "How does the heating work?"}]}'::jsonb
where settings->'starterPrompts'->0->>'label' = 'Checkout time';

-- Short stay code: a typed fallback for the QR code on the tablet.
alter table stays add column short_code text;
update stays set short_code = upper(substr(md5(random()::text || id::text), 1, 6)) where short_code is null;
create unique index stays_short_code on stays(short_code);
