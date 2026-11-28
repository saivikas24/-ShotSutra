import kohli from '../../assets/home/hero/kohli-batting.webp';
import tendulkar from '../../assets/home/hero/tendulkar-drive.webp';
import pull from '../../assets/home/hero/hatfield-heath-pull.webp';
import defensive from '../../assets/home/shots/sachin-defensive.webp';
import straightDrive from '../../assets/home/shots/trumper-straight-drive.webp';

export interface HomePhoto {
  id: string;
  src: string;
  width: number;
  height: number;
  alt: string;
  caption: string;
  title: string;
  author: string;
  source: string;
  license: string;
  licenseUrl: string;
  changes: string;
}

const commons = 'https://commons.wikimedia.org/wiki/File:';

export const homePhotos = {
  kohli: {
    id: 'kohli', src: kohli, width: 1920, height: 1116,
    alt: 'Virat Kohli in blue holding his bat between two New Zealand fielders',
    caption: 'Virat Kohli batting against New Zealand, 2010.',
    title: 'Virat Kohli Batting', author: 'lensbug.chandru (Dharma Chandru)',
    source: `${commons}Virat_Kohli_Batting.jpg`, license: 'CC BY 2.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/2.0/', changes: 'Resized and converted to WebP.',
  },
  tendulkar: {
    id: 'tendulkar', src: tendulkar, width: 1625, height: 806,
    alt: 'Sachin Tendulkar in white extending his bat as Australian fielders watch',
    caption: 'Sachin Tendulkar drives against Australia, 2010.',
    title: 'Sachin Tendulkar drives a ball 2010', author: 'Pulkit Sinha',
    source: `${commons}Sachin_Tendulkar_drives_a_ball_2010.jpg`, license: 'CC BY-SA 2.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/2.0/', changes: 'Converted to WebP at original dimensions.',
  },
  pull: {
    id: 'pull', src: pull, width: 1920, height: 960,
    alt: 'Hatfield Heath batter raising his bat after a lofted pull on a village cricket ground',
    caption: 'A Hatfield Heath batter plays a lofted pull, 2018.',
    title: 'Great Canfield CC v Hatfield Heath CC at Great Canfield, Essex, England 5', author: 'Acabashi',
    source: `${commons}Great_Canfield_CC_v_Hatfield_Heath_CC_at_Great_Canfield,_Essex,_England_5.jpg`, license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/', changes: 'Resized and converted to WebP.',
  },
  defensive: {
    id: 'defensive', src: defensive, width: 1280, height: 562,
    alt: 'Sachin Tendulkar lunging forward to defend with the ball just beside his bat',
    caption: 'Sachin Tendulkar defends against Australia, 2010.',
    title: 'Sachin defends the ball', author: 'Pulkit Sinha',
    source: `${commons}Sachin_defends_the_ball.jpg`, license: 'CC BY-SA 2.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/2.0/', changes: 'Resized and converted to WebP.',
  },
  straightDrive: {
    id: 'straight-drive', src: straightDrive, width: 1200, height: 968,
    alt: 'Archival black-and-white photograph of Victor Trumper stepping out of his crease with bat raised',
    caption: 'Victor Trumper steps out to drive, circa 1905.',
    title: 'Victor Trumper Drive, from Great Batsmen: Their Methods at a Glance (1905), p. 124', author: 'George Beldam',
    source: `${commons}Victor_Trumper_Drive.jpg`, license: 'Public Domain Mark 1.0',
    licenseUrl: 'https://creativecommons.org/publicdomain/mark/1.0/', changes: 'Converted to WebP at original dimensions.',
  },
} satisfies Record<string, HomePhoto>;
