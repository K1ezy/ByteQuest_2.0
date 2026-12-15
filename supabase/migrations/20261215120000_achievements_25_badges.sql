-- Expand ByteQuest's Achievements & Badges catalog from 15 to 25 learning-habit badges
-- adding the Language & Quizzes category and a 4th pinnacle Platinum tier.
-- Preserves all 15 existing badge codes and awarded student_badges rows.
INSERT INTO public.badges (code, name, description, icon_url, xp_bonus, criteria_json)
VALUES
    ('QUIZ_SCHOLAR', 'Quiz Scholar', 'Pass 5 distinct concept check quizzes.', '/badges/quiz-scholar.svg', 40, '{"metric":"passed_quizzes","threshold":5,"category":"language_quizzes","tier":"bronze","sort_order":16}'::jsonb),
    ('PERFECT_QUIZ', 'Perfect Score', 'Score 100% on 3 distinct concept check quizzes.', '/badges/perfect-quiz.svg', 50, '{"metric":"perfect_quizzes","threshold":3,"category":"language_quizzes","tier":"silver","sort_order":17}'::jsonb),
    ('PYTHON_BUILDER', 'Python Builder', 'Pass 5 distinct Python activities.', '/badges/python-builder.svg', 60, '{"metric":"python_passed","threshold":5,"category":"language_quizzes","tier":"silver","sort_order":18}'::jsonb),
    ('CPP_BUILDER', 'C++ Builder', 'Pass 5 distinct C++ activities.', '/badges/cpp-builder.svg', 60, '{"metric":"cpp_passed","threshold":5,"category":"language_quizzes","tier":"silver","sort_order":19}'::jsonb),
    ('JAVA_BUILDER', 'Java Builder', 'Pass 5 distinct Java activities.', '/badges/java-builder.svg', 60, '{"metric":"java_passed","threshold":5,"category":"language_quizzes","tier":"silver","sort_order":20}'::jsonb),
    ('POLYGLOT_CODER', 'Polyglot Coder', 'Pass at least 1 activity in Python, C++, and Java.', '/badges/polyglot-coder.svg', 150, '{"metric":"languages_passed","threshold":3,"category":"language_quizzes","tier":"platinum","sort_order":21}'::jsonb),
    ('CHALLENGE_ACE', 'Challenge Ace', 'Pass 10 distinct coding challenges.', '/badges/challenge-ace.svg', 90, '{"metric":"passed_challenges","threshold":10,"category":"problem_solving","tier":"gold","sort_order":22}'::jsonb),
    ('HARD_MODE_HERO', 'Hard Mode Hero', 'Pass 3 distinct Hard (Difficulty 3+) coding challenges.', '/badges/hard-mode-hero.svg', 125, '{"metric":"hard_challenges_passed","threshold":3,"category":"problem_solving","tier":"platinum","sort_order":23}'::jsonb),
    ('QUEST_LEGEND', 'Quest Legend', 'Complete 30 distinct learning activities.', '/badges/quest-legend.svg', 150, '{"metric":"distinct_passed_activities","threshold":30,"category":"milestones","tier":"platinum","sort_order":24}'::jsonb),
    ('STREAK_14', 'Fortnight Focus', 'Reach a 14-day learning streak in Asia/Manila time.', '/badges/fortnight-focus.svg', 150, '{"metric":"longest_streak","threshold":14,"category":"consistency","tier":"platinum","sort_order":25}'::jsonb)
ON CONFLICT (code) DO UPDATE SET
    name = EXCLUDED.name,
    description = EXCLUDED.description,
    icon_url = EXCLUDED.icon_url,
    xp_bonus = EXCLUDED.xp_bonus,
    criteria_json = EXCLUDED.criteria_json;
