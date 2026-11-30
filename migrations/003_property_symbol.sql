-- Property symbol for the guest header (a Lucide outline icon name).
update properties set branding = branding || '{"symbol": "mountain"}'::jsonb where slug = 'coillemore-house' and not (branding ? 'symbol');
update properties set branding = branding || '{"tagline": "Your personal concierge for the house, the local area and your stay."}'::jsonb
  where branding->>'tagline' = 'House questions, local ideas and a little help choosing what to do today.';
