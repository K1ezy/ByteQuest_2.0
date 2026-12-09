-- Expand ByteQuest's Achievements & Badges catalog to 15 learning-habit badges
-- across 4 categories (milestones, problem_solving, debugging, consistency)
-- and 3 visual tiers (bronze, silver, gold).
-- Preserves all 5 existing badge codes and awarded student_badges rows.
INSERT INTO public.badges (code, name, description, icon_url, xp_bonus, criteria_json)
VALUES
    ('FIRST_BLOOD', 'First Steps', 'Complete your first learning activity.', '/badges/first-steps.svg', 25, '{"metric":"successful_attempts","threshold":1,"category":"milestones","tier":"bronze","sort_order":1}'::jsonb),
    ('CODE_WARRIOR', 'Code Warrior', 'Complete 5 learning activities.', '/badges/code-warrior.svg', 50, '{"metric":"successful_attempts","threshold":5,"category":"milestones","tier":"silver","sort_order":2}'::jsonb),
    ('QUEST_VETERAN', 'Quest Veteran', 'Complete 15 learning activities.', '/badges/quest-veteran.svg', 100, '{"metric":"successful_attempts","threshold":15,"category":"milestones","tier":"gold","sort_order":3}'::jsonb),
    ('XP_MASTER', 'XP Master', 'Earn 250 experience points.', '/badges/xp-master.svg', 75, '{"metric":"xp_points","threshold":250,"category":"milestones","tier":"silver","sort_order":4}'::jsonb),
    ('XP_LEGEND', 'XP Legend', 'Earn 1,000 experience points.', '/badges/xp-legend.svg', 125, '{"metric":"xp_points","threshold":1000,"category":"milestones","tier":"gold","sort_order":5}'::jsonb),
    ('FIRST_TRY_PRO', 'Sharp Start', 'Pass 3 activities on the first attempt.', '/badges/sharp-start.svg', 50, '{"metric":"first_try_passes","threshold":3,"category":"problem_solving","tier":"bronze","sort_order":6}'::jsonb),
    ('SELF_SOLVER', 'Independent Thinker', 'Solve 3 coding challenges without hints.', '/badges/independent-thinker.svg', 50, '{"metric":"self_solved","threshold":3,"category":"problem_solving","tier":"silver","sort_order":7}'::jsonb),
    ('THREE_STAR_SOLVER', 'Clean Code', 'Earn 3 three-star challenge solves.', '/badges/clean-code.svg', 75, '{"metric":"three_star","threshold":3,"category":"problem_solving","tier":"gold","sort_order":8}'::jsonb),
    ('COMEBACK', 'Comeback', 'Pass a challenge after two failed attempts.', '/badges/comeback.svg', 25, '{"metric":"comebacks","threshold":1,"category":"debugging","tier":"bronze","sort_order":9}'::jsonb),
    ('BUG_HUNTER', 'Bug Hunter', 'Recover from 5 coding errors.', '/badges/bug-hunter.svg', 50, '{"metric":"recoveries_total","threshold":5,"category":"debugging","tier":"silver","sort_order":10}'::jsonb),
    ('DEBUG_MASTER', 'Master Debugger', 'Recover from 3 distinct error categories in Debugger Codex.', '/badges/master-debugger.svg', 75, '{"metric":"recovery_categories","threshold":3,"category":"debugging","tier":"gold","sort_order":11}'::jsonb),
    ('STREAK_3', 'Steady Rhythm', 'Reach a 3-day learning streak in Asia/Manila time.', '/badges/steady-rhythm.svg', 40, '{"metric":"longest_streak","threshold":3,"category":"consistency","tier":"bronze","sort_order":12}'::jsonb),
    ('ACTIVE_WEEK', 'Consistent Builder', 'Practice on 10 different calendar days.', '/badges/consistent-builder.svg', 60, '{"metric":"active_days_total","threshold":10,"category":"consistency","tier":"silver","sort_order":13}'::jsonb),
    ('STREAK_7', 'Week-Long Learner', 'Reach a 7-day learning streak in Asia/Manila time.', '/badges/week-long-learner.svg', 100, '{"metric":"longest_streak","threshold":7,"category":"consistency","tier":"gold","sort_order":14}'::jsonb),
    ('MEMORY_KEEPER', 'Memory Keeper', 'Pass 3 spaced-repetition memory reviews.', '/badges/memory-keeper.svg', 50, '{"metric":"passed_reviews","threshold":3,"category":"consistency","tier":"silver","sort_order":15}'::jsonb)
ON CONFLICT (code) DO UPDATE SET
    name = EXCLUDED.name,
    description = EXCLUDED.description,
    icon_url = EXCLUDED.icon_url,
    xp_bonus = EXCLUDED.xp_bonus,
    criteria_json = EXCLUDED.criteria_json;
