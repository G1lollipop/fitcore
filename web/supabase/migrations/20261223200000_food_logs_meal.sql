-- The foods of a photographed meal, so that one of them can be left out, put back or
-- given another amount later. Null for every other entry, and for all rows from before.
--
--   { "name": "English breakfast",   the meal's name while every food is in it
--     "portion": 1,                  how much of the whole meal was eaten
--     "foods": [ { "name", "amount"?, "calories", "protein", "carbs", "fat", "portion" } ] }
--
-- The row's own numbers stay the truth for every total. They can be edited by hand
-- without this column: the meal page then shares them out over the foods.
--
-- Apply BEFORE deploying the app version that reads the column. To undo, deploy the
-- version before it first, then: alter table public.food_logs drop column if exists meal;
--
-- Without a default the rows are not rewritten. The check reads each once, and all are
-- null. The lock is given up after five seconds of waiting, and then nothing has changed.
-- Row level security and grants are not touched.
begin;
set local lock_timeout = '5s';

alter table public.food_logs
  add column meal jsonb
  constraint food_logs_meal_check check (
    meal is null
    -- "is true", because a missing key gives null, and a check lets null pass.
    or (
      jsonb_typeof(meal) = 'object'
      and octet_length(meal::text) <= 16384
      and jsonb_typeof(meal -> 'foods') = 'array'
      and jsonb_array_length(
        case when jsonb_typeof(meal -> 'foods') = 'array' then meal -> 'foods' else '[]' end
      ) between 1 and 12
      -- Nothing but the keys above, and in a food only texts and numbers.
      and case when jsonb_typeof(meal) = 'object'
            then meal - array['name', 'portion', 'foods'] = '{}' else false end
      and not jsonb_path_exists(meal, 'strict $.foods[*] ? (@.type() != "object")', '{}', true)
      and not jsonb_path_exists(
        meal,
        '$.foods[*].keyvalue() ? (
          !(@.key like_regex "^(name|amount|calories|protein|carbs|fat|portion)$")
          || (@.value.type() != "string" && @.value.type() != "number")
        )',
        '{}', true
      )
      and jsonb_path_match(
        meal,
        'strict $.name.type() == "string" && $.name like_regex "^.{1,200}$" flag "s"
          && ($.portion == 0.25 || $.portion == 0.5 || $.portion == 0.75
            || $.portion == 1 || $.portion == 1.5 || $.portion == 2)',
        '{}', true
      )
      -- As many good foods as foods.
      and jsonb_array_length(jsonb_path_query_array(
        meal,
        '$.foods[*] ? (
          @.name like_regex "^.{1,100}$" flag "s"
          && (!exists(@.amount) || @.amount like_regex "^.{1,24}$" flag "s")
          && @.calories >= 0 && @.calories <= 100000
          && @.protein >= 0 && @.protein <= 100000
          && @.carbs >= 0 && @.carbs <= 100000
          && @.fat >= 0 && @.fat <= 100000
          && (@.portion == 0 || @.portion == 0.25 || @.portion == 0.5 || @.portion == 0.75
            || @.portion == 1 || @.portion == 1.5 || @.portion == 2)
        )',
        '{}', true
      )) = jsonb_array_length(
        case when jsonb_typeof(meal -> 'foods') = 'array' then meal -> 'foods' else '[]' end
      )
    ) is true
  );

comment on column public.food_logs.meal is
  'Foods of a photographed meal and how much of each was eaten. The row''s own numbers are the truth.';

commit;
