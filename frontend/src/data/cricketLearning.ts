import { modelProfiles } from '../modelConfig';
import { ALLOWED_EXTENSIONS, MAX_FILE_SIZE_MB } from '../utils/formatters';
import { MAX_VIDEO_DURATION_SECONDS, VIDEO_RESOLUTION_LIMIT } from '../utils/videoValidation';

interface Fundamental {
  title: string;
  explanation: string;
  mistake: string;
  cue: string;
  shot: string;
}

export const fundamentals: readonly Fundamental[] = [
  { title: 'Stance', explanation: 'Start with your feet comfortably apart, knees soft and eyes level. Set up so you can move forward or back after reading the delivery.', mistake: 'Starting so wide that the first step feels stuck.', cue: 'Can you step either way without rocking first?', shot: 'defensive' },
  { title: 'Grip', explanation: 'Let both hands sit close together on the handle. Keep the grip firm enough to control the face and relaxed enough to adjust it as the ball approaches.', mistake: 'Squeezing with the bottom hand so early that the face closes before contact.', cue: 'Relax your hands between deliveries.', shot: 'straight-drive' },
  { title: 'Backlift', explanation: 'The backlift prepares the bat before the downswing. Lift to a height you can control and leave room to bring the face to the ball.', mistake: 'Lifting too high for the time you have against a quicker delivery.', cue: 'Try a smaller pickup and see whether contact gets more consistent.', shot: 'cover-drive' },
  { title: 'Footwork', explanation: 'Read length and line before committing. A fuller ball often invites a step forward. Moving back can create time and room against a shorter ball.', mistake: 'Taking a large step before reading where the ball will bounce.', cue: 'Make the smallest move that gives you a stable base and room for the bat.', shot: 'square-cut' },
  { title: 'Contact', explanation: 'Track the ball towards the bat. Use the angle of the face and the point of contact to direct it. A late cut, for example, is met later than a drive.', mistake: 'Looking up at the target before meeting the ball.', cue: 'Try gentle soft-ball feeds and aim through a wide gate.', shot: 'late-cut' },
  { title: 'Follow-through', explanation: 'Let the finish match the shot. A drive can flow through its target, while a defensive block typically has a short finish.', mistake: 'Forcing a big finish and losing your balance.', cue: 'Finish in a position from which you could move again immediately.', shot: 'pull' },
];

export const knowledge = [
  { title: 'Scoring and dismissals', entries: [
    ['Runs and boundaries', 'Batters can run between the wickets. A ball struck by the bat typically scores four if it reaches the boundary after bouncing, or six if it first lands beyond the boundary.'],
    ['Overs and extras', 'An over has six valid deliveries. Wides and no-balls add extras and normally require another delivery. Byes and leg byes can also add to the team total.'],
    ['Common dismissals', 'Bowled, caught, leg before wicket (LBW), run out and stumped are common ways to lose a wicket. LBW depends on the line, impact and likely path of the ball, along with other conditions in the law.'],
    ['Crease, striker and innings', 'The crease marks the batter’s ground, the striker faces the delivery, and an innings is a team’s turn to bat. Competition playing conditions can change how a particular match is run.'],
  ] },
  { title: 'Delivery types', entries: [
    ['Yorker and full ball', 'A yorker pitches near the batter’s feet. A fuller ball that lands a little farther away may give the bat enough room to drive.'],
    ['Good length and short ball', 'A good-length delivery makes the forward-or-back decision difficult. A short ball pitches farther away and may rise higher. A bouncer is a deliberately short, rising delivery.'],
    ['Swing, seam and spin', 'Swing moves in the air, seam movement occurs off the pitch after the bounce, and spin applies rotation to influence the ball’s flight and direction after pitching.'],
  ] },
  { title: 'Fielding positions', entries: [
    ['Behind the batter', 'The wicketkeeper stands behind the striker’s wicket. Slips wait beside the keeper on the off side for edges, and third man is deeper behind square on the off side.'],
    ['Off side', 'Point is roughly square of the striker. Cover is farther forward, and mid-off is closer to the line of the pitch.'],
    ['Leg side', 'Square leg is roughly level with the striker. Midwicket is farther forward, and fine leg is behind square. Positions mirror when the batter changes handedness.'],
  ] },
  { title: 'Front-foot and back-foot shots', entries: [
    ['Front foot', 'Moving toward a full delivery can make a drive or forward defence easier to control.'],
    ['Back foot', 'Moving back can create time and space for a square cut or pull against a shorter delivery. Ball line and bounce still determine whether the shot is on.'],
  ], shots: ['cover-drive', 'defensive', 'square-cut', 'pull'] },
  { title: 'Match formats', entries: [
    ['Test', 'A multi-day format, often scheduled for up to five days, with up to two innings per team.'],
    ['ODI', 'One Day Internationals generally allow 50 overs per side and one innings each.'],
    ['T20I', 'Twenty20 Internationals generally allow 20 overs per side and one innings each. Local and junior competitions may use different formats.'],
  ] },
] as const;

export const equipment = [
  { title: 'Choose a bat that fits', entries: [
    ['Size', 'Start with your height and the maker’s size chart. Junior sizes are often numbered, Harrow is a common junior-to-adult transition size, and Short Handle is a common adult option. Try adjacent sizes with your gloves on and check you can take guard and swing comfortably.'],
    ['English willow and Kashmir willow', 'Both are used for cricket bats. English willow is common in premium ranges, while Kashmir willow is often offered in budget ranges. The individual bat’s build, balance and suitability for your ball type matter more than the label alone.'],
    ['Weight, pickup and budget', 'Weight is the bat’s mass. Pickup is how heavy it feels as you move it, which depends on where that mass sits. Compare controlled swings, keep room in your budget for protective kit, and ask how the bat needs to be prepared for the type of ball you play with.'],
  ] },
  { title: 'Fit your protective kit', entries: [
    ['Helmet and grille', 'For hard-ball batting, use a properly fitted cricket helmet with a grille that meets your competition’s rules and is suitable for the ball size. Ask a coach or club to check the fit before you play.'],
    ['Gloves and pads', 'Gloves should protect the fingers while letting you wrap your hands comfortably around the grip. Choose batting pads that cover the knee and shin without shifting as you move.'],
    ['Guards and footwear', 'Use a properly fitted groin protector, and discuss thigh, forearm, chest or neck protection with your coach for your level of play. Pick footwear with grip suited to the surface and check venue rules before wearing spikes.'],
  ] },
] as const;

export const checklist = [
  'A bat sized for your reach and the ball you use.',
  'A fitted helmet with grille, batting gloves, pads and a groin protector for hard-ball play.',
  'Footwear for the surface and any extra protection required by your club.',
  'A soft practice ball and a clear practice area for first drills.',
] as const;

export const references = {
  batting: [
    { label: 'ECB beginner’s guide to cricket', href: 'https://www.ecb.co.uk/play/how-to-play-cricket/beginners-guide' },
    { label: 'Cricket Australia batting masterclass on the pull and hook', href: 'https://www.cricket.com.au/news/3239930' },
  ],
  knowledge: [
    { label: 'MCC Laws of Cricket', href: 'https://lawsofcricket.lords.org/laws-of-cricket' },
    { label: 'ICC international formats', href: 'https://www.icc-cricket.com/about/cricket/game-formats/the-three-formats' },
    { label: 'ICC competition playing conditions', href: 'https://www.icc-cricket.com/about/cricket/rules-and-regulations/playing-conditions' },
  ],
  equipment: [
    { label: 'Kookaburra manufacturer size guide', href: 'https://www.kookaburrasport.co.uk/cricket-size-guide' },
    { label: 'Kookaburra bat materials and preparation', href: 'https://www.kookaburrasport.co.uk/bat-care' },
    { label: 'ECB recreational safety and protective equipment guidance', href: 'https://www.ecb.co.uk/about/policies/regulations/recreational-cricket' },
  ],
} as const;

export const faqGroups = [
  { title: 'Cricket basics', questions: [
    { question: 'What should I practise first?', answer: 'Start with a balanced stance and a straight-bat block or drive. Use a soft ball and a clear practice area while you learn to direct the ball.' },
    { question: 'What is the difference between off side and leg side?', answer: 'Off side is the side that the front of the batter’s body faces in a conventional side-on stance. Leg side is the opposite side, behind the batter’s legs. They mirror for left- and right-handed batters.' },
    { question: 'Does every delivery count towards an over?', answer: 'An over has six valid balls. A wide or no-ball adds an extra and does not count towards the six. The competition’s playing conditions may add other rules.' },
  ] },
  { title: 'Using ShotSutra', questions: [
    { question: 'How do I analyse a clip and which formats work?', answer: `Open the Analyzer, choose or drop a ${ALLOWED_EXTENSIONS.map(format => format.toUpperCase()).join(' or ')} clip up to ${MAX_FILE_SIZE_MB} MB, then select Analyse shot. The server limits clips to ${MAX_VIDEO_DURATION_SECONDS} seconds and ${VIDEO_RESOLUTION_LIMIT} pixels in either orientation. A supported file extension still needs decodable video content.` },
    { question: 'What is the difference between test accuracy and a model score?', answer: `V4’s ${modelProfiles.v4.accuracy}% held-out test accuracy is the fraction of test clips classified correctly. A model score ranks one shot class for your clip. It is uncalibrated and does not give the chance that the result is correct.` },
    { question: 'What can Detection Studio show?', answer: 'Detection Studio shows the V4 boxes, crops and available segmentation for the sampled frames when requested with a prediction. A bat box or mask may be missing. If V4 cannot find a usable batter crop, it cannot classify the clip. Try footage where the batter is clearly visible.' },
    { question: 'What does the Grad-CAM overlay mean?', answer: 'AI Vision highlights sampled regions that contributed to the model score. It cannot verify technique or tell you exactly when the bat hit the ball. Playback alignment is approximate and some samples may have little positive attribution. CPU mode supports AI Vision.' },
    { question: 'Does it work on a phone?', answer: 'The interface adapts to small screens. Native preview and synced playback depend on browser codec support. A browser-compatible MP4 is a good starting point. If playback fails but analysis succeeds, use the AI Vision frame gallery when available.' },
    { question: 'Who receives my video?', answer: 'Selecting a clip creates a local preview. Running analysis or AI Vision sends the video to the configured ShotSutra backend, which uses a temporary upload during processing and attempts to remove it when the worker finishes. Signing in lets you save prediction details to history. The saved record contains no uploaded video. Share clips only with permission from the people shown, and ask the operator about the policies of the instance you use.' },
  ] },
] as const;
