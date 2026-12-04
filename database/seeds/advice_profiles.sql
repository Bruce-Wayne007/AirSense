-- Health guidance per profile, per CPCB AQI category.
-- Written by a non-clinical team from widely published public-health guidance
-- (CPCB, WHO, US EPA AirNow). It is informational, not medical advice.
INSERT INTO advice_profiles (profile_id, name, description, icon, sort_order, aqi_threshold_rules, advice_text) VALUES
('runner', 'Runner', 'Outdoor runners, cyclists and fitness enthusiasts.', 'run', 1,
 '{"green_band": 50, "caution_band": 100, "avoid_band": 200}',
 '{
   "Good": {"do": ["Long runs, intervals and races are fine.", "Best window is early morning, 5-8 am.", "Hydrate normally."], "dont": ["Skip the warm-up just because the air is clean."]},
   "Satisfactory": {"do": ["Easy runs up to 60 minutes.", "Keep hard intervals shorter.", "Stay away from heavy traffic roads."], "dont": ["Do not push VO2 max sessions on main roads at rush hour."]},
   "Moderate": {"do": ["Cut volume by about a third.", "Run in a park or away from traffic.", "Use the cleanest window shown above."], "dont": ["Avoid intervals, hill repeats or long tempo runs.", "Do not run beside arterial roads."]},
   "Poor": {"do": ["Move the session indoors or to a treadmill.", "If you must go out, keep it under 30 minutes and easy.", "Wear an N95 if you are sensitive."], "dont": ["No hard efforts outdoors.", "Do not exercise during the evening inversion."]},
   "Very Poor": {"do": ["Train indoors only, with filtered air if possible.", "Keep the house closed and run a purifier."], "dont": ["Do not run outdoors.", "Do not open windows for ventilation."]},
   "Severe": {"do": ["Rest or train indoors only.", "Seal gaps, run a purifier, monitor breathing.", "Seek medical help for chest tightness or wheeze."], "dont": ["Do not go outdoors for exercise.", "Do not burn incense or candles indoors."]}
 }'::jsonb),

('child', 'Child', 'Children, school walks and outdoor play.', 'child', 2,
 '{"green_band": 50, "caution_band": 100, "avoid_band": 150}',
 '{
   "Good": {"do": ["Outdoor play and the school walk are fine.", "Open windows for fresh air."], "dont": ["Nothing to avoid today."]},
   "Satisfactory": {"do": ["Normal outdoor play, ideally in a park.", "Walk on quieter streets to school."], "dont": ["Do not play beside busy roads at pick-up time."]},
   "Moderate": {"do": ["Shorten outdoor play to 30-45 minutes.", "Prefer indoor games in the afternoon.", "Use the cleanest window above."], "dont": ["Avoid strenuous games like football in the open.", "Do not keep car windows open in traffic."]},
   "Poor": {"do": ["Keep outdoor play under 20 minutes.", "Walk the school route on the quieter side of the road.", "Close windows at home."], "dont": ["No outdoor sports.", "Do not let children play near construction dust."]},
   "Very Poor": {"do": ["Indoor play only.", "Use a purifier in the child''s room.", "Keep the school bag and shoes by the door to limit dust."], "dont": ["Do not send children out for play or errands.", "Do not burn mosquito coils indoors."]},
   "Severe": {"do": ["Keep children indoors all day.", "Run a purifier and keep doors closed.", "Watch for cough, wheeze or eye irritation and call a doctor."], "dont": ["No school walk if it can be avoided.", "Do not use incense, candles or wood fires."]}
 }'::jsonb),

('elder', 'Elder', 'Older adults and people with heart conditions.', 'elder', 3,
 '{"green_band": 50, "caution_band": 100, "avoid_band": 150}',
 '{
   "Good": {"do": ["Morning walks are fine.", "Open windows for an hour."], "dont": ["Nothing to avoid today."]},
   "Satisfactory": {"do": ["Gentle walks of 30 minutes.", "Choose parks over roadsides."], "dont": ["Avoid climbing stairs outdoors in traffic areas."]},
   "Moderate": {"do": ["Walk 15-20 minutes at a slow pace.", "Sit indoors with windows closed during peak hours.", "Take medicines as prescribed."], "dont": ["Avoid brisk walking or gardening.", "Do not exercise in the evening when pollution peaks."]},
   "Poor": {"do": ["Stay indoors as much as possible.", "Use a purifier if you have one.", "Keep a mask by the door for essential trips."], "dont": ["Do not go for walks.", "Do not sweep or burn waste."]},
   "Very Poor": {"do": ["Stay indoors, windows closed.", "Wear an N95 for any trip outside.", "Check blood pressure and oxygen if you monitor them."], "dont": ["Do not go out for morning walks.", "Do not use a broom that raises dust."]},
   "Severe": {"do": ["Remain indoors in a filtered room.", "Call a doctor for breathlessness, chest pain or dizziness.", "Keep emergency numbers handy."], "dont": ["Do not leave the house unless it is an emergency.", "Do not rely on cloth masks - they do not filter PM2.5."]}
 }'::jsonb),

('asthma', 'Asthma', 'People with asthma, COPD or other respiratory conditions.', 'lungs', 4,
 '{"green_band": 50, "caution_band": 100, "avoid_band": 100}',
 '{
   "Good": {"do": ["Normal activity is fine.", "Keep your reliever inhaler with you anyway."], "dont": ["Skip your controller medication."]},
   "Satisfactory": {"do": ["Light outdoor activity is fine.", "Keep windows closed during rush hour."], "dont": ["Do not exercise near traffic."]},
   "Moderate": {"do": ["Keep outdoor time short.", "Use your inhaler as prescribed before any exertion.", "Track symptoms in a diary."], "dont": ["Avoid outdoor exercise.", "Do not expose yourself to smoke or strong perfumes."]},
   "Poor": {"do": ["Stay indoors with windows closed.", "Use an air purifier in your main room.", "Follow your asthma action plan."], "dont": ["Do not go outdoors without an N95.", "Do not use incense or candles."]},
   "Very Poor": {"do": ["Stay in a filtered room.", "Have your reliever inhaler within reach.", "Call your doctor early if symptoms worsen."], "dont": ["Do not exercise outdoors.", "Do not open windows even for a short time."]},
   "Severe": {"do": ["Remain indoors, purifier on, windows sealed.", "Call a doctor or emergency services for wheeze, chest tightness or low oxygen.", "Keep your action plan and medicines ready."], "dont": ["Do not go outside.", "Do not delay medical help waiting for the air to clear."]}
 }'::jsonb),

('rider', 'Delivery rider', 'Delivery riders, gig workers and outdoor workers.', 'bike', 5,
 '{"green_band": 50, "caution_band": 100, "avoid_band": 200}',
 '{
   "Good": {"do": ["Normal shifts are fine.", "Take breaks in green areas when you can."], "dont": ["Nothing to avoid today."]},
   "Satisfactory": {"do": ["Wear a mask on long stretches of main road.", "Prefer quieter side streets."], "dont": ["Do not idle in traffic queues with your visor open."]},
   "Moderate": {"do": ["Wear an N95 for the whole shift.", "Take a 10-minute indoor break every 2 hours.", "Keep your visor closed."], "dont": ["Avoid long waits at junctions with heavy traffic.", "Do not skip meals and water - it worsens symptoms."]},
   "Poor": {"do": ["Use an N95 and keep it sealed.", "Shorten outdoor exposure where possible.", "Rinse your face and nose after the shift."], "dont": ["Do not take extra shifts outdoors today.", "Do not smoke during breaks."]},
   "Very Poor": {"do": ["Work only essential trips.", "N95 for every trip, changed when damp.", "Watch for headache, dizziness or breathlessness."], "dont": ["Do not work extended hours outside.", "Do not remove your mask in traffic."]},
   "Severe": {"do": ["Avoid outdoor work if you can.", "If you must ride, use an N95 and take frequent indoor breaks.", "Get medical help for chest pain or severe breathlessness."], "dont": ["Do not ride without respiratory protection.", "Do not ignore early symptoms."]}
 }'::jsonb)
ON CONFLICT (profile_id) DO UPDATE SET
  name = EXCLUDED.name, description = EXCLUDED.description, icon = EXCLUDED.icon,
  sort_order = EXCLUDED.sort_order, aqi_threshold_rules = EXCLUDED.aqi_threshold_rules,
  advice_text = EXCLUDED.advice_text;
