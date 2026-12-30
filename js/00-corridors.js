/**
 * Sierra Highway Status · Static Corridor Metadata, Shields, Fallbacks & Map Waypoints
 * Corridors:
 *  - i80  : I-80 (Colfax <-> Truckee) + Kings Beach (SR-267 / SR-89 / SR-28)
 *  - us50 : US-50 (Placerville <-> Heavenly) + SR-89 Luther Pass (to SR-88 Kirkwood)
 *  - sr88 : SR-88 (Jackson <-> Kirkwood <-> Carson Pass) + SR-89 Luther Pass (to US-50 Heavenly)
 */

const CALTRANS_D3_CCTV_URL = 'https://cwwp2.dot.ca.gov/data/d3/cctv/cctvStatusD03.json';
const CALTRANS_D3_CC_URL = 'https://cwwp2.dot.ca.gov/data/d3/cc/ccStatusD03.json';
const CALTRANS_D3_LCS_URL = 'https://cwwp2.dot.ca.gov/data/d3/lcs/lcsStatusD03.json';
const CALTRANS_D3_CMS_URL = 'https://cwwp2.dot.ca.gov/data/d3/cms/cmsStatusD03.json';

const CALTRANS_D10_CCTV_URL = 'https://cwwp2.dot.ca.gov/data/d10/cctv/cctvStatusD10.json';
const CALTRANS_D10_CC_URL = 'https://cwwp2.dot.ca.gov/data/d10/cc/ccStatusD10.json';
const CALTRANS_D10_LCS_URL = 'https://cwwp2.dot.ca.gov/data/d10/lcs/lcsStatusD10.json';
const CALTRANS_D10_CMS_URL = 'https://cwwp2.dot.ca.gov/data/d10/cms/cmsStatusD10.json';

// Corridor milepost boundaries
const CORRIDOR_MP_MIN = 133.0;
const CORRIDOR_MP_MAX = 192.0;

// Excluded camera IDs requested by user (340 = Hwy 80 at Kingvale EB 1)
const EXCLUDED_CAMERA_IDS = new Set(['340']);

// Shield SVGs for the 3 Sierra corridors
const CORRIDOR_SHIELDS = {
  i80: `
    <svg viewBox="0 0 64 64" width="44" height="44" role="img" aria-label="Interstate 80">
      <path d="M8 10 C18 4, 46 4, 56 10 C60 22, 58 46, 32 60 C6 46, 4 22, 8 10 Z" fill="#003f87" stroke="#ffffff" stroke-width="3.2" />
      <path d="M8.5 10.5 C18 5, 46 5, 55.5 10.5 L57.5 19.5 L6.5 19.5 Z" fill="#c8102e" />
      <line x1="6.5" y1="19.5" x2="57.5" y2="19.5" stroke="#ffffff" stroke-width="2" />
      <text x="32" y="16.2" text-anchor="middle" fill="#ffffff" font-family="Inter, sans-serif" font-size="6.4" font-weight="700" letter-spacing="0.8">INTERSTATE</text>
      <text x="32" y="45" text-anchor="middle" fill="#ffffff" font-family="Space Grotesk, sans-serif" font-size="25" font-weight="700">80</text>
    </svg>`,
  us50: `
    <svg viewBox="0 0 64 64" width="44" height="44" role="img" aria-label="US Highway 50">
      <path d="M12 8 Q22 12 32 7 Q42 12 52 8 L58 17 Q52 24 55 34 Q58 49 32 58 Q6 49 9 34 Q12 24 6 17 Z" fill="#ffffff" stroke="#0f172a" stroke-width="3.2" />
      <text x="32" y="21.5" text-anchor="middle" fill="#0f172a" font-family="Inter, sans-serif" font-size="7.5" font-weight="800" letter-spacing="0.8">U.S.</text>
      <text x="32" y="46" text-anchor="middle" fill="#0f172a" font-family="Space Grotesk, sans-serif" font-size="25" font-weight="700">50</text>
    </svg>`,
  sr88: `
    <svg viewBox="0 0 64 64" width="44" height="44" role="img" aria-label="California State Route 88">
      <path d="M32 6 C46 6, 56 14, 56 26 C56 44, 46 58, 32 58 C18 58, 8 44, 8 26 C8 14, 18 6, 32 6 Z" fill="#006b54" stroke="#ffffff" stroke-width="3.2" />
      <text x="32" y="19" text-anchor="middle" fill="#ffffff" font-family="Inter, sans-serif" font-size="6.4" font-weight="700" letter-spacing="0.7">CALIFORNIA</text>
      <text x="32" y="45" text-anchor="middle" fill="#ffffff" font-family="Space Grotesk, sans-serif" font-size="25" font-weight="700">88</text>
    </svg>`
};

// Corridor configuration metadata
const CORRIDORS = {
  i80: {
    id: 'i80',
    primaryRoute: 'I-80',
    badgeEB: 'I-80 EASTBOUND',
    badgeWB: 'I-80 WESTBOUND',
    titleEB: 'Colfax <span class="arrow-sep">→</span> Truckee <span class="arrow-sep">→</span> Kings Beach',
    titleWB: 'Kings Beach <span class="arrow-sep">→</span> Truckee <span class="arrow-sep">→</span> Colfax',
    subtitle: 'I-80 Sierra Corridor + Kings Beach Routes',
    elevSummaryEB: '2,414 ft → 7,221 ft Summit → 5,820 ft → 6,250 ft Lake',
    elevSummaryWB: '6,250 ft Lake → 5,820 ft → 7,221 ft Summit → 2,414 ft',
    dirBtnEB: { route: 'Colfax → Truckee → Kings Beach', shortRoute: 'Colfax → Kings Beach', tag: 'Eastbound · To Tahoe' },
    dirBtnWB: { route: 'Kings Beach → Truckee → Colfax', shortRoute: 'Kings Beach → Colfax', tag: 'Westbound · From Tahoe' },
    routeLabelEB: 'Eastbound I-80 + Truckee → Kings Beach',
    routeLabelWB: 'Kings Beach → Truckee + Westbound I-80',
    tripArrowEB: 'Colfax → Kings Beach',
    tripArrowWB: 'Kings Beach → Colfax',
    breadcrumbEB: 'Colfax → I-80 EB → Truckee → SR-267 SB / SR-89 SB → SR-28 EB → Kings Beach',
    breadcrumbWB: 'Kings Beach → SR-267 NB / SR-28 WB → SR-89 NB → Truckee → I-80 WB → Colfax',
    closuresTitleEB: 'Road Closures & Bulletins (Eastbound to Kings Beach)',
    closuresTitleWB: 'Road Closures & Bulletins (Westbound from Kings Beach)',
    chainsTitleEB: 'Chain Controls (Colfax → Kings Beach)',
    chainsTitleWB: 'Chain Controls (Kings Beach → Colfax)',
    cmsTitleEB: 'Electronic Highway Signs (I-80 EB)',
    cmsTitleWB: 'Electronic Highway Signs (I-80 WB)',
    updatesEyebrow: 'LIVE I-80 UPDATES · CHP TRUCKEE & CALTRANS D3',
    chpTabLabel: 'CHP Truckee',
    caltransTabLabel: 'Caltrans D3',
    xLinks: [
      { label: '𝕏 @CHP_Truckee ↗', href: 'https://x.com/search?q=from%3ACHP_Truckee%20(80%20OR%20Donner%20OR%20Truckee%20OR%20267%20OR%2089)&f=live', title: 'Latest @CHP_Truckee I-80 posts on X' },
      { label: '𝕏 @CaltransDist3 ↗', href: 'https://x.com/search?q=from%3ACaltransDist3%20(80%20OR%20Donner%20OR%20Truckee%20OR%20267%20OR%2028)&f=live', title: 'Latest @CaltransDist3 I-80 posts on X' }
    ],
    xNoteHtml: 'Showing real-time <strong>CHP Truckee CAD Dispatch</strong> + <strong>Caltrans D3</strong> feeds automatically. Click <strong>𝕏 @CHP_Truckee</strong> or <strong>𝕏 @CaltransDist3</strong> above for live X posts.',
    roadsLink: { label: 'Caltrans I-80 Conditions ↗', href: 'https://roads.dot.ca.gov/?roadnumber=80' },
    googleMapsEB: 'https://www.google.com/maps/dir/?api=1&origin=Colfax,+CA&destination=Kings+Beach,+CA&waypoints=Donner+Pass,+CA|Truckee,+CA&travelmode=driving',
    googleMapsWB: 'https://www.google.com/maps/dir/?api=1&origin=Kings+Beach,+CA&destination=Colfax,+CA&waypoints=Truckee,+CA|Donner+Pass,+CA&travelmode=driving',
    mpMin: 133.5,
    mpMax: 204.5,
    mainMpMax: 191.5,
    elevMin: 1500,
    elevMax: 7800,
    elevTicks: [2500, 5000, 7200],
    elevSubtitleEB: 'Colfax (2,414 ft) → Donner Summit (7,221 ft) → Truckee (5,820 ft) → Brockway (7,179 ft) → Kings Beach (6,250 ft)',
    elevSubtitleWB: 'Kings Beach (6,250 ft) → Brockway (7,179 ft) → Truckee (5,820 ft) → Donner Summit (7,221 ft) → Colfax (2,414 ft)',
    landmarks: [
      { mp: 134.61, label: 'Colfax', shortLabel: 'Colfax', priority: 1 },
      { mp: 153.49, label: 'Whitmore', shortLabel: 'Whitmore', priority: 2 },
      { mp: 169.5, label: 'Kingvale', shortLabel: 'Kingvale', priority: 3 },
      { mp: 176.29, label: "Donner (7,221')", shortLabel: 'Donner 7.2k', priority: 1 },
      { mp: 186.5, label: 'Truckee', shortLabel: 'Truckee', priority: 2 },
      { mp: 202.5, label: 'Kings Beach', shortLabel: 'Kings Bch', priority: 1 }
    ],
    connectorCurve: [
      { mp: 187.22, elev: 5928 },
      { mp: 197.5, elev: 7179 },
      { mp: 203.0, elev: 6250 }
    ],
    connectorRouteKey: 'SR-267'
  },

  us50: {
    id: 'us50',
    primaryRoute: 'US-50',
    badgeEB: 'US-50 EASTBOUND',
    badgeWB: 'US-50 WESTBOUND',
    titleEB: 'Placerville <span class="arrow-sep">→</span> Heavenly <span class="arrow-sep">·</span> SR-89',
    titleWB: 'Heavenly <span class="arrow-sep">→</span> Placerville <span class="arrow-sep">·</span> SR-89',
    subtitle: 'US-50 Echo Summit + SR-89 Luther Pass to SR-88 (Kirkwood)',
    elevSummaryEB: '1,856 ft → 7,377 ft Echo Summit → 6,256 ft Heavenly · SR-89 7,740 ft',
    elevSummaryWB: '6,256 ft Heavenly → 7,377 ft Echo Summit → 1,856 ft Placerville · SR-89',
    dirBtnEB: { route: 'Placerville → Heavenly (+ SR-89 → Kirkwood)', shortRoute: 'Placerville → Heavenly', tag: 'Eastbound · To Tahoe' },
    dirBtnWB: { route: 'Heavenly → Placerville (+ SR-89 from Kirkwood)', shortRoute: 'Heavenly → Placerville', tag: 'Westbound · From Tahoe' },
    routeLabelEB: 'Eastbound US-50 + SR-89 (Luther Pass) → Kirkwood',
    routeLabelWB: 'Kirkwood → SR-89 (Luther Pass) + Westbound US-50',
    tripArrowEB: 'Placerville → Heavenly',
    tripArrowWB: 'Heavenly → Placerville',
    breadcrumbEB: 'Placerville → US-50 EB → Echo Summit → Meyers → Heavenly · SR-89 SB (Luther Pass) → SR-88 WB → Kirkwood',
    breadcrumbWB: 'Kirkwood → SR-88 EB → SR-89 NB (Luther Pass) → Meyers / Heavenly → US-50 WB → Echo Summit → Placerville',
    closuresTitleEB: 'Road Closures & Bulletins (Placerville → Heavenly + SR-89)',
    closuresTitleWB: 'Road Closures & Bulletins (Heavenly → Placerville + SR-89)',
    chainsTitleEB: 'Chain Controls (US-50 EB + SR-89 SB → SR-88)',
    chainsTitleWB: 'Chain Controls (SR-88 / SR-89 NB + US-50 WB)',
    cmsTitleEB: 'Electronic Highway Signs (US-50 EB + SR-89)',
    cmsTitleWB: 'Electronic Highway Signs (US-50 WB + SR-89)',
    updatesEyebrow: 'LIVE US-50 & SR-89 UPDATES · CHP PLACERVILLE / SOUTH LAKE & CALTRANS D3',
    chpTabLabel: 'CHP PVL / SLT',
    caltransTabLabel: 'Caltrans D3/D10',
    xLinks: [
      { label: '𝕏 @CHPPlacerville ↗', href: 'https://x.com/CHPPlacerville', title: 'CHP Placerville official X feed' },
      { label: '𝕏 @CHPSouthLake ↗', href: 'https://x.com/CHPSouthLake', title: 'CHP South Lake Tahoe X feed (Echo Summit, Heavenly, SR-89)' },
      { label: '𝕏 @CaltransDist3 ↗', href: 'https://x.com/search?q=from%3ACaltransDist3%20(50%20OR%20Echo%20OR%20Meyers%20OR%2089%20OR%20Luther)&f=live', title: 'Latest @CaltransDist3 US-50 & SR-89 posts on X' }
    ],
    xNoteHtml: 'Showing real-time <strong>CHP Placerville &amp; South Lake Tahoe CAD</strong> + <strong>Caltrans D3/D10</strong> feeds automatically. Click <strong>𝕏 @CHPPlacerville</strong>, <strong>𝕏 @CHPSouthLake</strong>, or <strong>𝕏 @CaltransDist3</strong> above for live X posts.',
    roadsLink: { label: 'Caltrans US-50 Conditions ↗', href: 'https://roads.dot.ca.gov/?roadnumber=50' },
    googleMapsEB: 'https://www.google.com/maps/dir/?api=1&origin=Placerville,+CA&destination=Heavenly+Mountain+Resort,+South+Lake+Tahoe,+CA&waypoints=Echo+Summit,+CA|Meyers,+CA&travelmode=driving',
    googleMapsWB: 'https://www.google.com/maps/dir/?api=1&origin=Heavenly+Mountain+Resort,+South+Lake+Tahoe,+CA&destination=Placerville,+CA&waypoints=Meyers,+CA|Echo+Summit,+CA&travelmode=driving',
    mpMin: 44.5,
    mpMax: 127.0,
    mainMpMax: 108.5,
    elevMin: 1200,
    elevMax: 9000,
    elevTicks: [2500, 5000, 7500],
    elevSubtitleEB: 'Placerville (1,856 ft) → Echo Summit (7,377 ft) → Heavenly (6,256 ft) · SR-89 Luther Pass (7,740 ft) → Carson Pass (8,573 ft) → Kirkwood (7,800 ft)',
    elevSubtitleWB: 'Kirkwood (7,800 ft) → Carson Pass (8,573 ft) → SR-89 Luther Pass (7,740 ft) · Heavenly (6,256 ft) → Echo Summit (7,377 ft) → Placerville (1,856 ft)',
    landmarks: [
      { mp: 46.2, label: 'Placerville', shortLabel: 'Placerville', priority: 1 },
      { mp: 58.9, label: 'Pollock Pines', shortLabel: 'Pollock', priority: 3 },
      { mp: 82.3, label: 'Wrights Lk', shortLabel: 'Kyburz', priority: 3 },
      { mp: 95.0, label: "Echo (7,377')", shortLabel: 'Echo 7.4k', priority: 1 },
      { mp: 107.5, label: 'Heavenly', shortLabel: 'Heavenly', priority: 2 },
      { mp: 115.0, label: "SR-89 (7.7k)", shortLabel: 'SR-89', priority: 2 },
      { mp: 125.5, label: 'Kirkwood', shortLabel: 'Kirkwood', priority: 1 }
    ],
    connectorCurve: [
      { mp: 107.47, elev: 6256 },
      { mp: 114.5, elev: 7740 },
      { mp: 118.5, elev: 7050 },
      { mp: 122.0, elev: 8573 },
      { mp: 126.0, elev: 7800 }
    ],
    connectorRouteKey: 'SR-89'
  },

  sr88: {
    id: 'sr88',
    primaryRoute: 'SR-88',
    badgeEB: 'SR-88 EASTBOUND',
    badgeWB: 'SR-88 WESTBOUND',
    titleEB: 'Jackson <span class="arrow-sep">→</span> Kirkwood <span class="arrow-sep">·</span> SR-89',
    titleWB: 'Kirkwood <span class="arrow-sep">→</span> Jackson <span class="arrow-sep">·</span> SR-89',
    subtitle: 'SR-88 Carson Pass + SR-89 Luther Pass to US-50 (Heavenly)',
    elevSummaryEB: '1,217 ft → 7,800 ft Kirkwood → 8,573 ft Carson Pass → SR-89 Heavenly',
    elevSummaryWB: 'Heavenly → SR-89 7,740 ft → 8,573 ft Carson Pass → 7,800 ft Kirkwood → 1,217 ft',
    dirBtnEB: { route: 'Jackson → Kirkwood (+ SR-89 → Heavenly)', shortRoute: 'Jackson → Kirkwood', tag: 'Eastbound · To Kirkwood' },
    dirBtnWB: { route: 'Kirkwood → Jackson (+ SR-89 from Heavenly)', shortRoute: 'Kirkwood → Jackson', tag: 'Westbound · From Kirkwood' },
    routeLabelEB: 'Eastbound SR-88 (Jackson → Kirkwood) + SR-89 → Heavenly',
    routeLabelWB: 'Heavenly → SR-89 + Westbound SR-88 (Kirkwood → Jackson)',
    tripArrowEB: 'Jackson → Kirkwood',
    tripArrowWB: 'Kirkwood → Jackson',
    breadcrumbEB: 'Jackson → SR-88 EB → Pine Grove → Dew Drop → Carson Spur → Kirkwood → Carson Pass → SR-89 NB → Heavenly',
    breadcrumbWB: 'Heavenly → SR-89 SB (Luther Pass) → Picketts Jct → Carson Pass → Kirkwood → Carson Spur → SR-88 WB → Jackson',
    closuresTitleEB: 'Road Closures & Bulletins (Jackson → Kirkwood + SR-89)',
    closuresTitleWB: 'Road Closures & Bulletins (Heavenly / Kirkwood → Jackson)',
    chainsTitleEB: 'Chain Controls (SR-88 EB + SR-89 NB → Heavenly)',
    chainsTitleWB: 'Chain Controls (SR-89 SB + SR-88 WB → Jackson)',
    cmsTitleEB: 'Electronic Highway Signs (SR-88 EB + SR-89)',
    cmsTitleWB: 'Electronic Highway Signs (SR-88 WB + SR-89)',
    updatesEyebrow: 'LIVE SR-88 & SR-89 UPDATES · CHP AMADOR / SOUTH LAKE & CALTRANS D10',
    chpTabLabel: 'CHP Amador / SLT',
    caltransTabLabel: 'Caltrans D10/D3',
    xLinks: [
      { label: '𝕏 @CaltransDist10 ↗', href: 'https://x.com/search?q=from%3ACaltransDist10%20(88%20OR%20Carson%20OR%20Kirkwood%20OR%2089%20OR%20Luther)&f=live', title: 'Latest @CaltransDist10 SR-88 & SR-89 posts on X' },
      { label: '𝕏 @CHPSouthLake ↗', href: 'https://x.com/CHPSouthLake', title: 'CHP South Lake Tahoe X feed (Alpine Co, Kirkwood, Carson Pass, SR-89)' },
      { label: '𝕏 #Hwy88 Live ↗', href: 'https://x.com/search?q=(Hwy88%20OR%20SR88%20OR%20%22Highway%2088%22%20OR%20%22Carson%20Pass%22%20OR%20%22Carson%20Spur%22%20OR%20Kirkwood)&f=live', title: 'Live X search for Hwy 88, Carson Pass, Carson Spur & Kirkwood' }
    ],
    xNoteHtml: 'Showing real-time <strong>CHP Amador &amp; South Lake CAD</strong> + <strong>Caltrans D10/D3</strong> feeds automatically. Note: CHP Amador (Jackson) does not maintain a dedicated X account — live Amador dispatch is pulled directly from CHP CAD alongside <strong>𝕏 @CaltransDist10</strong> &amp; <strong>𝕏 @CHPSouthLake</strong>.',
    roadsLink: { label: 'Caltrans SR-88 Conditions ↗', href: 'https://roads.dot.ca.gov/?roadnumber=88' },
    googleMapsEB: 'https://www.google.com/maps/dir/?api=1&origin=Jackson,+CA&destination=Kirkwood,+CA&waypoints=Pine+Grove,+CA|Silver+Lake,+CA&travelmode=driving',
    googleMapsWB: 'https://www.google.com/maps/dir/?api=1&origin=Kirkwood,+CA&destination=Jackson,+CA&waypoints=Silver+Lake,+CA|Pine+Grove,+CA&travelmode=driving',
    mpMin: 38.0,
    mpMax: 126.0,
    mainMpMax: 111.0,
    elevMin: 800,
    elevMax: 9100,
    elevTicks: [2500, 5000, 8500],
    elevSubtitleEB: 'Jackson (1,217 ft) → Pine Grove (2,575 ft) → Peddler Hill (7,200 ft) → Kirkwood (7,800 ft) → Carson Pass (8,573 ft) → SR-89 Luther Pass (7,740 ft) → Heavenly (6,256 ft)',
    elevSubtitleWB: 'Heavenly (6,256 ft) → SR-89 Luther Pass (7,740 ft) → Carson Pass (8,573 ft) → Kirkwood (7,800 ft) → Peddler Hill (7,200 ft) → Pine Grove (2,575 ft) → Jackson (1,217 ft)',
    landmarks: [
      { mp: 39.5, label: 'Jackson', shortLabel: 'Jackson', priority: 1 },
      { mp: 49.2, label: 'Pine Grove', shortLabel: 'Pine Grv', priority: 3 },
      { mp: 63.5, label: 'Dew Drop', shortLabel: 'Dew Drop', priority: 2 },
      { mp: 77.8, label: 'Peddler (7.2k)', shortLabel: 'Peddler', priority: 3 },
      { mp: 93.0, label: 'Kirkwood', shortLabel: 'Kirkwood', priority: 1 },
      { mp: 103.5, label: 'Carson (8.6k)', shortLabel: 'Carson 8.6k', priority: 2 },
      { mp: 116.0, label: 'SR-89 (7.7k)', shortLabel: 'SR-89', priority: 3 },
      { mp: 124.8, label: 'Heavenly', shortLabel: 'Heavenly', priority: 1 }
    ],
    terrainSpine: [
      { mp: 39.5, elev: 1217 },
      { mp: 49.23, elev: 2575 },
      { mp: 57.3, elev: 3350 },
      { mp: 63.5, elev: 4100 },
      { mp: 70.7, elev: 5450 },
      { mp: 77.8, elev: 7200 },
      { mp: 90.8, elev: 7260 },
      { mp: 93.9, elev: 7990 },
      { mp: 95.7, elev: 7800 },
      { mp: 101.8, elev: 8573 },
      { mp: 109.6, elev: 7050 }
    ],
    connectorCurve: [
      { mp: 109.6, elev: 7050 },
      { mp: 115.5, elev: 7740 },
      { mp: 121.0, elev: 6345 },
      { mp: 125.0, elev: 6256 }
    ],
    connectorRouteKey: 'SR-89'
  }
};

// Fallback static metadata for I-80 (13 cameras, excluding Kingvale EB 1)
const FALLBACK_CAMERAS = [
  { id: '66', corridor: 'i80', route: 'I-80', name: 'Hwy 80 at Colfax', shortName: 'Colfax', place: 'Colfax', county: 'Placer', direction: 'East', elevation: 2414, milepost: 134.61, lat: 39.095665, lon: -120.949353, inService: true, currentImageURL: 'https://cwwp2.dot.ca.gov/data/d3/cctv/image/hwy80atcolfax/hwy80atcolfax.jpg', streamingVideoURL: 'https://wzmedia.dot.ca.gov/D3/80_Colfax_PLA80_EB.stream/playlist.m3u8', referenceImages: [] },
  { id: '69', corridor: 'i80', route: 'I-80', name: 'Hwy 80 at Whitmore Grade', shortName: 'Whitmore Grade', place: 'Blue Canyon', county: 'Placer', direction: 'West', elevation: 5022, milepost: 153.49, lat: 39.269867, lon: -120.719639, inService: true, currentImageURL: 'https://cwwp2.dot.ca.gov/data/d3/cctv/image/hwy80atwhitmoregrade/hwy80atwhitmoregrade.jpg', streamingVideoURL: 'https://wzmedia.dot.ca.gov/D3/80_Whitmore_Grade_PLA80_WB.stream/playlist.m3u8', referenceImages: [] },
  { id: '339', corridor: 'i80', route: 'I-80', name: 'Hwy 80 at Kingvale EB 2', shortName: 'Kingvale EB 2', place: 'Soda Springs', county: 'Placer', direction: 'East', elevation: 6095, milepost: 170.396, lat: 39.313528, lon: -120.449498, inService: true, currentImageURL: 'https://cwwp2.dot.ca.gov/data/d3/cctv/image/hwy80atkingvaleeb2/hwy80atkingvaleeb2.jpg', streamingVideoURL: 'https://wzmedia.dot.ca.gov/D3/80_Kingvale_PLA80_EB_2.stream/playlist.m3u8', referenceImages: [] },
  { id: '71', corridor: 'i80', route: 'I-80', name: 'Hwy 80 at Kingvale WB', shortName: 'Kingvale WB', place: 'Soda Springs', county: 'Placer', direction: 'West', elevation: 6128, milepost: 171.01, lat: 39.31582, lon: -120.439405, inService: true, currentImageURL: 'https://cwwp2.dot.ca.gov/data/d3/cctv/image/hwy80atkingvalewb/hwy80atkingvalewb.jpg', streamingVideoURL: 'https://wzmedia.dot.ca.gov/D3/80_Kingvale_PLA80_WB.stream/playlist.m3u8', referenceImages: [] },
  { id: '72', corridor: 'i80', route: 'I-80', name: 'Hwy 80 at Soda Springs EB', shortName: 'Soda Springs EB', place: 'Soda Springs', county: 'Nevada', direction: 'East', elevation: 6692, milepost: 173.76, lat: 39.326506, lon: -120.389657, inService: true, currentImageURL: 'https://cwwp2.dot.ca.gov/data/d3/cctv/image/hwy80atsodaspringseb/hwy80atsodaspringseb.jpg', streamingVideoURL: 'https://wzmedia.dot.ca.gov/D3/80_Soda_Springs_NEV80_EB.stream/playlist.m3u8', referenceImages: [] },
  { id: '108', corridor: 'i80', route: 'I-80', name: 'Hwy 80 at Castle Peak', shortName: 'Castle Peak', place: 'Soda Springs', county: 'Nevada', direction: 'East', elevation: 7165, milepost: 175.78, lat: 39.334602, lon: -120.355626, inService: true, currentImageURL: 'https://cwwp2.dot.ca.gov/data/d3/cctv/image/hwy80atcastlepeak/hwy80atcastlepeak.jpg', streamingVideoURL: 'https://wzmedia.dot.ca.gov/D3/80_Castle_Peak_NEV80_EB.stream/playlist.m3u8', referenceImages: [] },
  { id: '104', corridor: 'i80', route: 'I-80', name: 'Hwy 80 at Donner Summit', shortName: 'Donner Summit', place: 'Soda Springs', county: 'Nevada', direction: 'East', elevation: 7221, milepost: 176.29, lat: 39.339039, lon: -120.347722, inService: true, currentImageURL: 'https://cwwp2.dot.ca.gov/data/d3/cctv/image/hwy80atdonnersummit/hwy80atdonnersummit.jpg', streamingVideoURL: 'https://wzmedia.dot.ca.gov/D3/80_Donner_Summit_JWO_NEV80_EB.stream/playlist.m3u8', referenceImages: [] },
  { id: '107', corridor: 'i80', route: 'I-80', name: 'Hwy 80 at Donner Lake', shortName: 'Donner Lake', place: 'Truckee', county: 'Nevada', direction: 'West', elevation: 6394, milepost: 180.46, lat: 39.33075, lon: -120.285422, inService: true, currentImageURL: 'https://cwwp2.dot.ca.gov/data/d3/cctv/image/hwy80atdonnerlake/hwy80atdonnerlake.jpg', streamingVideoURL: 'https://wzmedia.dot.ca.gov/D3/80_Donner_Lake_Rd_JEO_NEV80_WB.stream/playlist.m3u8', referenceImages: [] },
  { id: '74', corridor: 'i80', route: 'I-80', name: 'Hwy 80 at Old Ag Sta', shortName: 'Old Ag Station (Truckee)', place: 'Truckee', county: 'Nevada', direction: 'West', elevation: 5905, milepost: 184.13, lat: 39.323597, lon: -120.219099, inService: true, currentImageURL: 'https://cwwp2.dot.ca.gov/data/d3/cctv/image/hwy80atoldagsta/hwy80atoldagsta.jpg', streamingVideoURL: 'https://wzmedia.dot.ca.gov/D3/80_AG_Station_NEV80_EB.stream/playlist.m3u8', referenceImages: [] },
  { id: '75', corridor: 'i80', route: 'I-80', name: 'Hwy 80 at Hwy 89', shortName: 'Hwy 89 (Truckee)', place: 'Truckee', county: 'Nevada', direction: 'East', elevation: 5898, milepost: 184.77, lat: 39.322884, lon: -120.207395, inService: true, currentImageURL: 'https://cwwp2.dot.ca.gov/data/d3/cctv/image/hwy80athwy89/hwy80athwy89.jpg', streamingVideoURL: 'https://wzmedia.dot.ca.gov/D3/80_JCT89S_NEV80_EB.stream/playlist.m3u8', referenceImages: [] },
  { id: '76', corridor: 'i80', route: 'I-80', name: 'Hwy 80 at 267', shortName: 'Hwy 267 (Truckee)', place: 'Truckee', county: 'Nevada', direction: 'East', elevation: 5928, milepost: 187.22, lat: 39.33791, lon: -120.16833, inService: true, currentImageURL: 'https://cwwp2.dot.ca.gov/data/d3/cctv/image/hwy80at267/hwy80at267.jpg', streamingVideoURL: 'https://wzmedia.dot.ca.gov/D3/80_JCT267_NEV80_EB.stream/playlist.m3u8', referenceImages: [] },
  { id: '77', corridor: 'i80', route: 'I-80', name: 'Hwy 80 at Truckee Scales', shortName: 'Truckee Scales', place: 'Truckee', county: 'Nevada', direction: 'West', elevation: 5826, milepost: 189.85, lat: 39.362234, lon: -120.130051, inService: true, currentImageURL: 'https://cwwp2.dot.ca.gov/data/d3/cctv/image/hwy80attruckeescales/hwy80attruckeescales.jpg', streamingVideoURL: 'https://wzmedia.dot.ca.gov/D3/80_Truckee_Scales_NEV80_WB.stream/playlist.m3u8', referenceImages: [] },
  { id: '188', corridor: 'i80', route: 'I-80', name: 'Hwy 80 at Truckee Scales WB', shortName: 'Truckee Scales WB', place: 'Truckee', county: 'Nevada', direction: 'West', elevation: 5820, milepost: 190.393, lat: 39.36354, lon: -120.12443, inService: true, currentImageURL: 'https://cwwp2.dot.ca.gov/data/d3/cctv/image/hwy80attruckeescaleswb/hwy80attruckeescaleswb.jpg', streamingVideoURL: 'https://wzmedia.dot.ca.gov/D3/80_Truckee_Scales_JEO_NEV80_WB.stream/playlist.m3u8', referenceImages: [] }
];

// Waypoints for Interactive Leaflet Corridor Map
const SR267_WAYPOINTS = [
  [39.3379, -120.1683],
  [39.3175, -120.1450],
  [39.2775, -120.1038],
  [39.2615, -120.0725],
  [39.2377, -120.0265]
];

const SR89_SR28_WAYPOINTS = [
  [39.3229, -120.2074],
  [39.2089, -120.1992],
  [39.1677, -120.1454],
  [39.1930, -120.1035],
  [39.2283, -120.0711],
  [39.2377, -120.0265]
];

const US50_WAYPOINTS = [
  [38.7285, -120.8079],
  [38.7345, -120.6762],
  [38.7560, -120.5919],
  [38.7738, -120.4710],
  [38.7687, -120.4466],
  [38.7760, -120.2960],
  [38.7865, -120.2104],
  [38.8112, -120.1243],
  [38.8191, -120.0759],
  [38.8132, -120.0293],
  [38.8509, -120.0230],
  [38.9133, -120.0046],
  [38.9486, -119.9572]
];

const SR88_WAYPOINTS = [
  [38.3488, -120.7741],
  [38.4077, -120.6504],
  [38.4450, -120.5680],
  [38.4930, -120.4830],
  [38.5280, -120.4020],
  [38.5670, -120.2920],
  [38.6590, -120.1210],
  [38.6740, -120.0880],
  [38.7029, -120.0725],
  [38.6942, -119.9885],
  [38.7765, -119.9365]
];

const SR89_LUTHER_WAYPOINTS = [
  [38.7765, -119.9365],
  [38.7867, -119.9469],
  [38.8210, -120.0040],
  [38.8509, -120.0230]
];

const SR88_CARSON_PASS_WAYPOINTS = [
  [38.7029, -120.0725],
  [38.7045, -120.0445],
  [38.6942, -119.9885],
  [38.7320, -119.9610],
  [38.7765, -119.9365]
];
