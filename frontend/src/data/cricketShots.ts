export const shotCategories = ['Defence', 'Drives', 'Cuts', 'Leg-side shots', 'Sweeps and scoops', 'Lofted shots'] as const;
export type ShotCategory = typeof shotCategories[number];
export const difficulties = ['Foundational', 'Intermediate', 'Advanced'] as const;
export type Difficulty = typeof difficulties[number];

export interface YouTubeTutorial {
  videoId: string;
  title: string;
  creator: string;
  startSeconds?: number;
  lesson?: string;
}

const driveTutorial: YouTubeTutorial = {
  videoId: 'yeImrfgNJoM',
  title: 'DRIVE Like a Pro - Full Cricket Drive Technique Breakdown + Drills',
  creator: 'CoachCricXI - Online Cricket Coaching',
  lesson: 'Shared drive technique and drills.',
};

const hookAndPullTutorial: YouTubeTutorial = {
  videoId: '_CX9V4poN8U',
  title: 'CRICKET BATTING COACHING - HOW TO PLAY THE PULL AND HOOK SHOT!',
  creator: 'Pro Performance Cricket',
};

const loftedDriveTutorial: YouTubeTutorial = {
  videoId: 'KvJsRqaJsgg',
  title: 'How to Play a Lofted Drive | Cricket',
  creator: 'SIKANA English',
  lesson: 'Shared lofted-drive fundamentals for both lofted shot guides.',
};

function weatherleyChapter(startSeconds: number, lesson: string): YouTubeTutorial {
  return {
    videoId: 'mMQTV--fKv0',
    title: 'All Cricket Batting SHOTS Explained: How To Bat In Cricket & Play EVERY Stroke | Joe Weatherley',
    creator: 'CRICKET LIFE STORIES',
    startSeconds,
    lesson,
  };
}

export interface CricketShot {
  name: string;
  slug: string;
  category: ShotCategory;
  difficulty: Difficulty;
  description: string;
  situation: string;
  execution: readonly [stance: string, footwork: string, batMovement: string, contact: string, followThrough: string];
  mistakes: readonly string[];
  coachingTip: string;
  practice: string;
  related: readonly string[];
  tutorial?: YouTubeTutorial;
}

// Order and spelling follow the V4 and V3 classifier labels.
export const cricketShots: readonly CricketShot[] = [
  {
    name: 'Cover Drive', slug: 'cover-drive', category: 'Drives', difficulty: 'Intermediate',
    description: 'A front-foot drive that sends the ball along the ground through the covers.',
    situation: 'Look for a full ball outside off stump that you can reach comfortably and a gap between cover and extra cover.',
    execution: ['Start balanced with your eyes level and hands relaxed.', 'Step towards the line of the ball without stretching.', 'Bring the bat down in a smooth arc towards the cover gap.', 'Meet the ball in front of the body with the face pointing through cover.', 'Let the bat finish towards the target and stay balanced.'],
    mistakes: ['Chasing a wide ball with the hands alone.', 'Opening the face early and guiding the ball towards the slips.'],
    coachingTip: 'Let the line of the delivery decide whether to drive or leave.',
    practice: 'Use a soft ball on a tee and aim between two flat markers at cover.',
    related: ['straight-drive', 'lofted-offside', 'defensive'],
    tutorial: driveTutorial,
  },
  {
    name: 'Defensive', slug: 'defensive', category: 'Defence', difficulty: 'Foundational',
    description: 'A controlled block that protects the wicket and takes pace off the ball.',
    situation: 'Use against a ball threatening the stumps when conditions or match situation reward keeping your wicket.',
    execution: ['Start with soft hands and a stable base.', 'Move forward for a fuller ball or back when the bounce gives you room.', 'Bring a straight bat down close to the front pad.', 'Meet the ball under your eyes with a slight downward face.', 'Keep the finish compact so the ball drops close.'],
    mistakes: ['Pushing hard at the ball.', 'Leaving a gap between bat and pad on a straight delivery.'],
    coachingTip: 'Judge a block by control and how close the ball finishes.',
    practice: 'Ask a coach for gentle underarm soft-ball feeds and try to deaden each ball into a marked area.',
    related: ['straight-drive', 'cover-drive'],
    tutorial: weatherleyChapter(264, 'Forward defence'),
  },
  {
    name: 'Down The Wicket', slug: 'down-the-wicket', category: 'Drives', difficulty: 'Advanced',
    description: 'An advance out of the crease to meet the ball earlier. The footwork defines this class, and the finishing shot can vary.',
    situation: 'Most useful against a slower bowler when you read the flight early and can reach the pitch comfortably.',
    execution: ['Stay balanced in the crease and watch the release.', 'Advance with short, quick steps along the ball’s line.', 'Set your base before swinging and keep the bat available for a block.', 'Meet the ball near the pitch with the face directed into the chosen gap.', 'Finish balanced and recover toward the crease if the ball stays nearby.'],
    mistakes: ['Charging before reading length.', 'Taking a final stride so large that you lose balance.'],
    coachingTip: 'Practise the decision to stop and defend when the bowler shortens the length.',
    practice: 'Rehearse the steps without a ball before using slow, coach-fed soft tosses.',
    related: ['straight-drive', 'lofted-legside', 'lofted-offside'],
    tutorial: weatherleyChapter(1109, 'Using feet against spin'),
  },
  {
    name: 'Flick', slug: 'flick', category: 'Leg-side shots', difficulty: 'Intermediate',
    description: 'A timed redirect off the pads into a leg-side gap, often between square leg and midwicket.',
    situation: 'A full delivery on middle or leg stump gives room to turn the ball using its pace.',
    execution: ['Start upright with relaxed wrists.', 'Make a small step towards the line while leaving space for your hands.', 'Bring the bat down close to the body and turn the face towards leg side.', 'Contact just in front of the pads with your head steady.', 'Let the wrists release naturally towards the gap.'],
    mistakes: ['Closing the face before the ball arrives.', 'Stepping across the line and trapping the bat behind the pad.'],
    coachingTip: 'Use timing and face angle to change direction.',
    practice: 'Use gentle soft-ball feeds on the pads and aim through a wide ground-level gate.',
    related: ['sweep', 'straight-drive', 'lofted-legside'],
    tutorial: { videoId: '3c_0A_-2_t0', title: 'How to Play a Flick Shot | Cricket', creator: 'SIKANA English' },
  },
  {
    name: 'Hook', slug: 'hook', category: 'Leg-side shots', difficulty: 'Advanced',
    description: 'A cross-bat shot against higher short bowling, typically towards square leg or fine leg.',
    situation: 'Consider it only against a controllable shoulder-height short ball. Evasion is a valid choice against extra pace or bounce.',
    execution: ['Begin with a balanced base and track the bounce.', 'Adjust back and across while keeping your head stable.', 'Bring the bat across at the height of the ball with a compact swing.', 'Meet the ball in front or slightly to the side while maintaining sight of it.', 'Let the shoulders turn through and finish in balance.'],
    mistakes: ['Swinging late at a ball already near the helmet.', 'Taking your eyes off the ball and losing control of the top edge.'],
    coachingTip: 'Read bounce first and leave balls above your comfortable hitting height.',
    practice: 'Shadow the movement first. Advance to controlled soft-ball feeds in a net under a coach and avoid live bouncer practice alone.',
    related: ['pull', 'upper-cut'],
    tutorial: hookAndPullTutorial,
  },
  {
    name: 'Late Cut', slug: 'late-cut', category: 'Cuts', difficulty: 'Advanced',
    description: 'A delicate guide behind point that uses the pace of the ball and late contact.',
    situation: 'Use when a ball outside off stump gives enough width and a gap opens towards third man.',
    execution: ['Stay light on your feet with your hands relaxed.', 'Make a small back-and-across adjustment to create room.', 'Keep the backswing short and open the face late.', 'Meet the ball beside you with soft hands and guide it down.', 'Finish with a short movement towards third man.'],
    mistakes: ['Cutting a ball too close to off stump.', 'Swinging hard or playing too early and losing the fine angle.'],
    coachingTip: 'Think of guiding the ball into a gap behind square.',
    practice: 'Use slow soft-ball feeds wide of off stump and guide them towards a ground target behind point.',
    related: ['square-cut', 'upper-cut'],
    tutorial: { videoId: 'uY0HkBsUaOA', title: 'How to Play a Late Cut | Cricket', creator: 'SIKANA English' },
  },
  {
    name: 'Lofted Legside', slug: 'lofted-legside', category: 'Lofted shots', difficulty: 'Advanced',
    description: 'An aerial scoring shot into the leg side, often over infielders towards midwicket or long-on.',
    situation: 'Choose a hittable full ball on or near the pads with a clear aerial target and room to swing.',
    execution: ['Start balanced and identify the intended leg-side zone.', 'Make room for the swing with a controlled step towards the ball.', 'Swing through the line on an upward path towards the target.', 'Meet the ball cleanly in front with the bat face aimed at the chosen zone.', 'Let the bat finish high and keep your balance.'],
    mistakes: ['Trying to lift a ball too far outside off stump.', 'Leaning back early and losing clean contact.'],
    coachingTip: 'Pick one scoring zone and build the shot around clean timing.',
    practice: 'Use soft balls in an enclosed net with a coach and aim above a marked leg-side line.',
    related: ['flick', 'lofted-offside', 'down-the-wicket'],
    tutorial: loftedDriveTutorial,
  },
  {
    name: 'Lofted Offside', slug: 'lofted-offside', category: 'Lofted shots', difficulty: 'Advanced',
    description: 'An aerial strike through the off side, typically towards extra cover or long-off.',
    situation: 'Look for a full ball in reach around off stump and enough space above or beyond the infield.',
    execution: ['Set a balanced base and choose the off-side target.', 'Step towards the line without reaching outside a stable base.', 'Swing through the line with a rising path.', 'Contact in front with the face angled towards the gap.', 'Finish high in the target direction and recover your stance.'],
    mistakes: ['Opening the face too early and slicing the ball.', 'Reaching for wide deliveries and losing the swing path.'],
    coachingTip: 'Build from a grounded drive and introduce elevation only on suitable feeds.',
    practice: 'Use a soft ball and a clear off-side target in an enclosed net.',
    related: ['cover-drive', 'lofted-legside', 'straight-drive'],
    tutorial: loftedDriveTutorial,
  },
  {
    name: 'Pull', slug: 'pull', category: 'Leg-side shots', difficulty: 'Intermediate',
    description: 'A cross-bat shot that redirects a short ball towards square leg or midwicket.',
    situation: 'Look for a short delivery around waist to chest height that you can strike under control.',
    execution: ['Stay balanced and track the bounce.', 'Move back to give yourself time and space for the bat.', 'Turn the shoulders and bring the bat across through the ball.', 'Meet the ball in front and control the face for a grounded shot.', 'Allow the body to rotate and finish balanced.'],
    mistakes: ['Pulling a ball that is too full or too high.', 'Falling away and losing the ability to keep the shot down.'],
    coachingTip: 'Start with placement through square leg and add pace once contact is reliable.',
    practice: 'Use gentle waist-high soft-ball feeds with a coach and set a ground target at square leg.',
    related: ['hook', 'flick', 'lofted-legside'],
    tutorial: hookAndPullTutorial,
  },
  {
    name: 'Reverse Sweep', slug: 'reverse-sweep', category: 'Sweeps and scoops', difficulty: 'Advanced',
    description: 'A low reverse-bat sweep that redirects the ball into the off side, often behind point.',
    situation: 'Typically played against spin when the length allows low contact and the off-side field offers a gap.',
    execution: ['Read the release from a balanced stance.', 'Lower your base with a controlled front step.', 'Rotate the bat into the reverse position and swing low across the line.', 'Meet the ball low and in front, directing the face into the off-side gap.', 'Finish compactly and regain your base.'],
    mistakes: ['Committing before reading the line and length.', 'Getting too low too early and losing reach or balance.'],
    coachingTip: 'Learn the bat-face orientation with slow shadow swings before adding a feed.',
    practice: 'Use a soft ball on a low tee and aim toward a marked off-side gap.',
    related: ['sweep', 'late-cut', 'scoop'],
    tutorial: {
      videoId: 'I_Xe3i8ZsyI',
      title: 'How to play the REVERSE SWEEP | Reverse Sweep Training and Drills | Cricket Batting Coaching',
      creator: 'CoachCricXI - Online Cricket Coaching',
    },
  },
  {
    name: 'Scoop', slug: 'scoop', category: 'Sweeps and scoops', difficulty: 'Advanced',
    description: 'A controlled lift that redirects the ball over or beside the wicketkeeper using the delivery’s pace.',
    situation: 'A manageable fuller ball and a fine fielding gap can make the option available in limited-overs play.',
    execution: ['Read the release with a stable base.', 'Lower into a comfortable position with clear sight of the ball.', 'Present an angled face with a small, controlled bat movement.', 'Meet the ball in front and let the angled face redirect it upward.', 'Keep the finish short and regain your stance.'],
    mistakes: ['Moving the head into the line of a fast ball.', 'Trying to manufacture elevation with a large swing.'],
    coachingTip: 'Build the skill around face angle and a predictable feed.',
    practice: 'Use a stationary soft ball first, then coach-fed slow balls in a net with the keeper’s area clear.',
    related: ['sweep', 'reverse-sweep', 'upper-cut'],
    tutorial: weatherleyChapter(1036, 'Scoop shot'),
  },
  {
    name: 'Square Cut', slug: 'square-cut', category: 'Cuts', difficulty: 'Intermediate',
    description: 'A cross-bat stroke that hits a short, wide delivery square on the off side through point.',
    situation: 'Choose a short ball outside off stump with enough width to free your arms.',
    execution: ['Wait with a relaxed grip and watch the bounce.', 'Adjust back and across while leaving room to swing.', 'Bring the bat across with a level to slightly downward path.', 'Make contact beside or just in front of you with the face aimed through point.', 'Finish through the target and stay in balance.'],
    mistakes: ['Cutting when the ball is too close to the body.', 'Getting under the ball unintentionally and offering a catch.'],
    coachingTip: 'Check that the delivery gives you width before committing.',
    practice: 'Use slow, short soft-ball feeds outside off and aim between two markers at point.',
    related: ['late-cut', 'upper-cut', 'cover-drive'],
    tutorial: { videoId: 'sIWH8hFk5EY', title: 'How to Play a Square Cut | Cricket', creator: 'SIKANA English' },
  },
  {
    name: 'Straight Drive', slug: 'straight-drive', category: 'Drives', difficulty: 'Foundational',
    description: 'A straight-bat stroke that sends the ball back past the bowler along the ground.',
    situation: 'A full ball on or near the stumps can be driven when you reach its line in balance.',
    execution: ['Start with eyes level and a relaxed grip.', 'Step towards the line with a stable front foot.', 'Bring the bat down straight and close to the body.', 'Meet the ball in front with the face pointing down the ground.', 'Follow through along the target line and stay balanced.'],
    mistakes: ['Swinging across a straight delivery.', 'Reaching forward so far that the head drifts outside the base.'],
    coachingTip: 'Use a narrow ground target to train the direction of the bat face.',
    practice: 'Use a soft ball on a tee and drive it through two cones placed straight ahead.',
    related: ['cover-drive', 'defensive', 'down-the-wicket'],
    tutorial: driveTutorial,
  },
  {
    name: 'Sweep', slug: 'sweep', category: 'Sweeps and scoops', difficulty: 'Intermediate',
    description: 'A low cross-bat stroke that scores along the leg side, often behind square.',
    situation: 'Most often used against spin when the line and length allow comfortable low contact.',
    execution: ['Read the length from a balanced stance.', 'Take a controlled front step and lower the back knee as comfortable.', 'Swing the bat low across the line towards leg side.', 'Meet the ball in front with the face guiding it down.', 'Finish through the target and recover to a stable stance.'],
    mistakes: ['Sweeping a ball that will bounce above the planned contact point.', 'Dropping the head so early that you lose sight of the ball.'],
    coachingTip: 'Use a comfortable base. A deeper knee bend is optional.',
    practice: 'Sweep a soft ball from a low tee before trying gentle underarm feeds.',
    related: ['reverse-sweep', 'flick', 'scoop'],
    tutorial: weatherleyChapter(876, 'Sweep shot'),
  },
  {
    name: 'Upper Cut', slug: 'upper-cut', category: 'Cuts', difficulty: 'Advanced',
    description: 'An upward guide that uses the bounce of a short ball to send it over the off-side field.',
    situation: 'A short delivery well outside off stump can be guided over the close catchers when the height is manageable.',
    execution: ['Keep the head level and judge the bounce.', 'Move back and give your hands room away from the body.', 'Use a compact rising motion and an open bat face.', 'Meet the ball away from the body while it is within comfortable reach.', 'Finish upwards towards the gap and recover balance.'],
    mistakes: ['Reaching for a ball too close to the head.', 'Swinging hard and losing control of the face.'],
    coachingTip: 'Start with controlled deflection and leave deliveries above your hitting range.',
    practice: 'Use supervised soft-ball feeds well outside off stump in a net. Progress only when you can control the contact.',
    related: ['square-cut', 'late-cut', 'hook'],
    tutorial: weatherleyChapter(812, 'Upper cut'),
  },
];

export const findShot = (slug: string | undefined) => cricketShots.find(shot => shot.slug === slug);

export function filterShots(query: string, category: string, difficulty: string) {
  const terms = query.toLowerCase().trim().split(/\s+/);
  return cricketShots.filter(shot =>
    (!category || shot.category === category) && (!difficulty || shot.difficulty === difficulty) &&
    terms.every(term => `${shot.name} ${shot.category} ${shot.description} ${shot.situation}`.toLowerCase().includes(term)));
}
