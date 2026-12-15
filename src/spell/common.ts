/**
 * The most frequent English words. Used only to break ties between a
 * misplaced-space fix ("kin dof" -> "kind of") and a single-word fix
 * ("dof" -> "doff"): common words are the likelier intent.
 */
export const COMMON_WORDS = new Set(
  `a about above after again against all almost also always am an and another any anything are around as at
  away back be because been before being below best better between big both but by came can can't come
  could day did didn't do does doesn't doing don't done down during each early even ever every eye eyes
  face far feel felt few find first for found from full get give go going good got great had hand has have
  having he head her here him himself his home how i i'm if in into is isn't it it's its itself just keep
  kind knew know last later least left less let life like little long look made make man many may me might
  mind more most mother much must my myself need never new next night no not nothing now of off often old on
  once one only or other our out over own part people place put quite rather really right room said same saw
  say see seem seemed she should side since small so some something still such take than that that's the
  their them then there there's these they thing things think this those though thought three through time
  to today together too took toward two under until up upon us use used very want was way we well went were
  what when where which while who whole why will with within without word words work world would write
  writing year years yet you your yourself
  lot won't wouldn't couldn't shouldn't i'd i'll i've you're they're we're let's okay maybe actually probably
  anyone everyone everything else enough sure kind sort being getting going trying`.split(/\s+/),
);

export const isCommon = (w: string): boolean => COMMON_WORDS.has(w.toLowerCase());
