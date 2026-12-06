-- Seed data for Godzilla Cinegraph. Every statement is an upsert, so the file
-- can be run again after an update without duplicating rows.

-- The 16 catalog products of the store.
insert into products (id, category, name, tagline, note, icon, sort, pricing) values
  ('artwork', 'graphic', 'Custom Artwork', 'Single creative artworks, designed or retouched to your brief.', '', 'Palette', 0, '{"kind": "unit", "unit": "artwork", "unitPlural": "artworks", "standard": 1800, "bulkMin": 5, "bulkRate": 1500, "packageRate": 1000, "min": 1, "max": 20, "defaultQty": 1}'::jsonb),
  ('carousel', 'graphic', 'Social Media Carousel', 'Slide-by-slide storytelling for feeds that swipe, priced per page.', 'A 5 page carousel comes to Rs. 3,250 at the standard rate.', 'Layers', 1, '{"kind": "unit", "unit": "page", "unitPlural": "pages", "standard": 650, "packageRate": 450, "min": 1, "max": 10, "defaultQty": 5}'::jsonb),
  ('digital-card', 'graphic', 'Digital Business Card', 'A tap-to-save card carrying every link you pitch.', '', 'Smartphone', 2, '{"kind": "flat", "standard": 4250}'::jsonb),
  ('paper-card', 'graphic', 'Paper Business Card', 'Double-sided design delivered as a print-ready PDF.', '', 'CreditCard', 3, '{"kind": "flat", "standard": 2500, "packageRate": 1850, "maxQty": 5}'::jsonb),
  ('letterhead', 'graphic', 'Letterhead Design', 'Print-ready PDF plus an editable Word format.', '', 'FileText', 4, '{"kind": "flat", "standard": 1850, "packageRate": 1000, "maxQty": 5}'::jsonb),
  ('flyer', 'graphic', 'Flyer / Leaflet', 'Single-sided promotional leaflet.', '', 'Newspaper', 5, '{"kind": "flat", "standard": 3500, "packageRate": 2500, "maxQty": 10}'::jsonb),
  ('poster', 'graphic', 'Poster Design', 'A3 and A2 event and advertising posters.', '', 'Frame', 6, '{"kind": "flat", "standard": 3500, "packageRate": 2500, "maxQty": 10}'::jsonb),
  ('flex-banner', 'graphic', 'Flex Banner / Outdoor Billboard', 'Large format, high-resolution layouts for outdoor printing.', '', 'Megaphone', 7, '{"kind": "flat", "standard": 3500, "packageRate": 2500, "maxQty": 10}'::jsonb),
  ('rollup', 'graphic', 'Roll-up Banner', 'Exhibition and stall banners that set up in seconds.', '', 'RectangleVertical', 8, '{"kind": "flat", "standard": 3500, "packageRate": 2500, "maxQty": 10}'::jsonb),
  ('label', 'graphic', 'Product Label', 'Bottle, jar and box label layouts.', '', 'Tag', 9, '{"kind": "flat", "standard": 3500, "packageRate": 2500, "maxQty": 10}'::jsonb),
  ('box', 'graphic', 'Product Box Design', 'Complete dieline cut setup for print-ready packaging.', '', 'Package', 10, '{"kind": "flat", "standard": 6500, "packageRate": 5500, "maxQty": 5}'::jsonb),
  ('pouch', 'graphic', 'Pouch / Sachet Design', 'Flexible packaging sheet layouts, ready for production.', '', 'ShoppingBag', 11, '{"kind": "flat", "standard": 3500, "packageRate": 2500, "maxQty": 10}'::jsonb),
  ('logo-basic', 'logo', 'Basic / Startup Logo', '2 design concepts, delivered in PNG and JPG formats.', '', 'PenTool', 12, '{"kind": "flat", "standard": 3500, "packageRate": 2500, "maxQty": 3}'::jsonb),
  ('logo-pro', 'logo', 'Professional Logo', '3 unique concepts with color palette, fonts and a business card design.', 'All final deliverables are developed exclusively for the single logo concept you select.', 'Sparkles', 13, '{"kind": "flat", "standard": 10500, "packageRate": 9500, "maxQty": 3}'::jsonb),
  ('logo-corporate', 'logo', 'Corporate Identity Package', '4+ premium concepts, brand guideline manual, social media kit and stationery design.', 'All final deliverables are developed exclusively for the single logo concept you select.', 'Crown', 14, '{"kind": "flat", "standard": 24500, "packageRate": 23500, "maxQty": 2}'::jsonb),
  ('web-upload', 'web', 'Product Upload & Catalog Setup', 'Your e-commerce catalog uploaded, tagged and inventory-ready.', '', 'Store', 15, '{"kind": "tiered", "includes": ["Product title, detailed description and pricing setup", "Product image optimization: resizing and web compression", "Correct category and tag mapping", "Inventory setup: stock quantity and SKU assignment"], "tiers": [{"label": "Up to 15 items", "short": "15", "items": 15, "standard": 4500, "packageRate": 3500}, {"label": "Up to 25 items", "short": "25", "items": 25, "standard": 7000, "packageRate": 6000}, {"label": "Up to 50 items", "short": "50", "items": 50, "standard": 12500, "packageRate": 11500}, {"label": "Up to 100 items", "short": "100", "items": 100, "standard": 22000, "packageRate": 21000}, {"label": "Up to 150 items", "short": "150", "items": 150, "standard": 32000, "packageRate": 31000}]}'::jsonb)
on conflict (id) do update set name = excluded.name, tagline = excluded.tagline, note = excluded.note, pricing = excluded.pricing, updated_at = now();
-- Two bundles & offers so the store's offer shelf is not empty on a fresh
-- install. A bundle's pricing holds the ids of the products it contains.
insert into products (id, category, name, tagline, note, icon, sort, pricing) values
  ('bundle-print-starter', 'graphic', 'Print Starter Kit', 'Business cards, letterhead and a flyer designed as one consistent set.', '', 'Package', 16, '{"kind": "bundle", "standard": 7000, "packageRate": 7000, "items": ["paper-card", "letterhead", "flyer"]}'::jsonb),
  ('bundle-brand-basic', 'logo', 'Startup Brand Kit', 'A startup logo plus matching paper cards — one identity, one order.', '', 'Sparkles', 17, '{"kind": "bundle", "standard": 4900, "packageRate": 4900, "items": ["logo-basic", "paper-card"]}'::jsonb)
on conflict (id) do update set name = excluded.name, tagline = excluded.tagline, note = excluded.note, pricing = excluded.pricing, updated_at = now();



insert into site_config (key, value) values
  ('site', '{"currency": "LKR", "currencySymbol": "Rs.", "packageMinQty": 2, "contactEmail": "godzillagraphic7323@gmail.com", "contactPhone": "+94 77 423 2772", "whatsapp": "https://wa.link/4urkaw", "storeOpen": true, "usdRate": 305, "pagesVisible": {"index": true, "agency": true, "services": true, "store": true, "portfolio": false, "process": true, "contact": true}}'::jsonb)
on conflict (key) do update set value = excluded.value, updated_at = now();
-- The portfolio page starts hidden: switch it on in the admin panel (Pages tab).



-- ============ portfolio seed ============
-- Sample showcase projects (replace/edit from the admin panel).
insert into portfolio_projects (id, title, client, category, summary, description, image_url, tags, sort) values
  ('sunrise-tea-brand', 'Sunrise Tea rebrand', 'Sunrise Tea', 'logo', 'A full identity rebuild for a boutique Ceylon tea exporter.', 'Complete logo family, packaging system for three tea lines and a brand guideline manual delivered in four weeks.', 'images/cover-art.webp', '["Logo", "Packaging", "Brand Guide"]', 0),
  ('colomoto-flyers', 'ColoMoto campaign design', 'ColoMoto', 'graphic', 'A flyer and poster series for a city-wide promotion.', 'A 12-piece flyer, poster and roll-up banner set for a seasonal campaign, print-ready in ten days.', 'images/logo-light.webp', '["Flyer", "Poster", "Print"]', 1),
  ('lankafe-web', 'LankaFe catalog setup', 'LankaFe', 'web', 'Product upload and catalog setup for a growing online store.', '150 products uploaded, photographed, tagged and inventory-ready, with bulk pricing tiers configured.', 'images/octopus-hero-sm.webp', '["E-commerce", "Catalog", "Web"]', 2),
  ('lankafe-social-calendar', 'LankaFe social media calendar', 'LankaFe', 'social', 'A month of daily posts planned, published and answered across Facebook and Instagram.', 'Content pillars, a 30-day calendar and community replies managed end to end, with reach growing 40% in the first quarter.', 'images/cover-art.webp', '["Facebook","Instagram","Community"]', 3),
  ('novavideo-launch', 'Nova Events launch film', 'Nova Events', 'video', 'A 60-second launch film cut from a half-day shoot, with captions sized for every feed.', 'Shot, edited and color-graded in-house with AI-assisted captioning and three aspect-ratio exports for Reels, TikTok and YouTube Shorts.', 'images/cover-art.webp', '["Video Editing","Reels","Motion"]', 4),
  ('greenleaf-content-series', 'GreenLeaf content series', 'GreenLeaf', 'content', 'A 12-part explainer series filmed, written and designed natively for each channel.', 'Short-form video, carousel posts and long-form articles produced as one series, each piece adapted to the platform it lives on.', 'images/cover-art.webp', '["Content","Video","Copy"]', 5),
  ('aquabrand-refresh', 'Aqua Lanka brand refresh', 'Aqua Lanka', 'branding', 'A full identity refresh: wordmark, palette, stationery and a brand guideline manual.', 'Four premium concepts explored, one carried through to print-ready stationery and a 24-page guideline manual the team can use unassisted.', 'images/cover-art.webp', '["Branding","Identity","Guidelines"]', 6),
  ('colomoto-ad-campaign', 'ColoMoto boosted campaign', 'ColoMoto', 'marketing', 'A two-week boosted campaign targeted at three cities, reported weekly.', 'Creative, audience setup and daily budget management for Meta and Google, with a weekly report the owner could actually read.', 'images/cover-art.webp', '["Meta Ads","Google","Reporting"]', 7)
on conflict (id) do update set title = excluded.title, summary = excluded.summary, updated_at = now();

-- Client logo wall (sample entries; edit from admin).
insert into client_logos (name, link, sort) values
  ('Sunrise Tea', 'https://example.com', 0),
  ('ColoMoto', 'https://example.com', 1),
  ('LankaFe', 'https://example.com', 2),
  ('Aqua Lanka', 'https://example.com', 3),
  ('Nova Events', 'https://example.com', 4),
  ('GreenLeaf', 'https://example.com', 5);

-- Testimonials (sample entries; edit from admin).
insert into testimonials (quote, author, role, rating, sort) values
  ('They rebuilt our whole brand in a month — packaging, logo, the works. Sales followed within weeks.', 'Dilani Perera', 'Founder, Sunrise Tea', 5, 0),
  ('Fast, precise and genuinely creative. The campaign set paid for itself on the first weekend.', 'Mohamed Rizvi', 'Marketing Lead, ColoMoto', 5, 1),
  ('Our catalog went from zero to 150 products, properly tagged and ready to sell. Zero friction.', 'Sanduni Fernando', 'Owner, LankaFe', 5, 2);



-- ============ services seed (the six cards from the original /services page) ============
insert into services (id, icon, title, description, features, sort) values
  ('social-media-strategy', 'compass', 'Social Media Strategy Development & Management', 'Strategy developed around your goals, then managed day to day: planning, publishing and presence across every platform your audience calls home.', '["Strategy","Planning","Management"]'::jsonb, 0),
  ('content-creation', 'clapperboard', 'Content Creation', 'Scroll-stopping content built natively for each channel: filmed, designed and written to elevate your brand''s digital presence.', '["Facebook","Instagram","TikTok","YouTube"]'::jsonb, 1),
  ('video-ai', 'film', 'Video Editing & AI Video Making', 'Sharp edits and AI-assisted video production: cut, color, sound and motion that keep thumbs still and eyes on your brand.', '["Video Editing","AI Video","Motion"]'::jsonb, 2),
  ('videography-design', 'camera', 'Videography & Graphic Design', 'From the shoot to the final frame, on-brand footage and print-grade design carrying one visual language.', '["Videography","Graphic Design"]'::jsonb, 3),
  ('ad-boosting', 'megaphone', 'Ad Boosting & Digital Marketing', 'Precision-targeted ad boosting and campaigns that put your budget where it converts, never where it just burns.', '["Ad Boosting","Meta Ads","Google"]'::jsonb, 4),
  ('community-web', 'users', 'Community Management & Web Handling', 'Comments, messages and your web presence handled with one voice, so every touchpoint stays alive, consistent and selling.', '["Community","Web Handling","Support"]'::jsonb, 5)
on conflict (id) do update set title = excluded.title, description = excluded.description, features = excluded.features, icon = excluded.icon, updated_at = now();
