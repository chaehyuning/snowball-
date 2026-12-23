import { typeOut } from "./game.mjs";
import { tr, EN } from "./i18n.mjs";
// 디자인 포트폴리오처럼 화면 가장자리에 장면 정보를 싣는 부분
import { PLACES } from "./picker.mjs";

// 장면마다: 배경 필기체 지명, 도시와 지역, 관광 홍보 문구, 도시 소개,
// 랜드마크 실제 좌표(위키백과 기준), 흩날리는 것
const INFO = {
  japan: {
    word: "Japan", city: "Fujiyoshida", region: "Yamanashi, Japan", landmark: "Mount Fuji",
    coord: "35°21′39″N  138°43′39″E", particle: "Cherry blossoms",
    tagline: "Where the mountain fills the sky",
    text: "후지산 북쪽 기슭의 도시. 해발 3,776m 후지산이 마을 어디서나 보이고, 4월 초에는 아라쿠라야마 공원의 벚꽃과 5층탑 너머로 산이 한 화면에 담긴다. 후지산은 2013년 유네스코 세계유산이 됐다.",
  },
  korea: {
    word: "Korea", city: "Seoul", region: "Yongsan-gu, Korea", landmark: "N Seoul Tower",
    coord: "37°33′04″N  126°59′18″E", particle: "City lights",
    tagline: "The city lights up from the hilltop",
    text: "서울 한가운데 남산 꼭대기에 선 높이 236m 타워. 1980년 일반에 처음 열렸고, 전망대에서 도심과 한강을 360도로 내려다본다. 난간에는 연인들이 건 사랑의 자물쇠가 빼곡하다.",
  },
  canada: {
    word: "Canada", city: "Québec City", region: "Québec, Canada", landmark: "Château Frontenac",
    coord: "46°48′43″N  71°12′18″W", particle: "Maple leaves",
    tagline: "The walled city on the St. Lawrence",
    text: "멕시코 북쪽 북미에서 유일하게 성벽이 남은 도시로, 구시가지는 1985년 유네스코 세계유산이 됐다. 1893년 문을 연 샤토 프롱트낙 호텔이 세인트로렌스강 위 언덕에 서 있고, 드라마 〈도깨비〉 촬영지로 알려졌다.",
  },
  australia: {
    word: "Australia", city: "Sydney", region: "New South Wales, Australia", landmark: "Sydney Opera House",
    coord: "33°51′25″S  151°12′55″E", particle: "Sea spray",
    tagline: "Sails on the harbour",
    text: "덴마크 건축가 예른 웃손이 설계해 1973년 문을 연 오페라하우스. 조개껍데기 같은 지붕을 타일 100만 장 넘게 덮었고, 2007년 유네스코 세계유산이 됐다. 뒤로 하버 브리지가 항구를 가로지른다.",
  },
  finland: {
    word: "Finland", city: "Rovaniemi", region: "Lapland, Finland", landmark: "Santa Claus Village",
    coord: "66°32′37″N  25°50′51″E", particle: "Snowflakes",
    tagline: "Cross the Arctic Circle on foot",
    text: "라플란드의 주도. 산타클로스 마을 한가운데로 북극권 경계선(북위 66°33′)이 지나가서 걸어서 넘을 수 있고, 산타 우체국에서 편지를 부치면 산타 우체국 소인이 찍혀 나간다.",
  },
  china: {
    word: "China", city: "Beijing", region: "Dongcheng, Beijing, China", landmark: "Forbidden City",
    coord: "39°54′57″N  116°23′27″E", particle: "Ginkgo leaves",
    tagline: "Five centuries behind red walls",
    text: "1420년 완공된 명·청 황궁. 황제 24명이 살았고 건물 980여 채가 남아 있다. 1987년 유네스코 세계유산이 됐고, 지금은 고궁박물원으로 공개된다.",
  },
  egypt: {
    word: "Egypt", city: "Giza", region: "Greater Cairo, Egypt", landmark: "Pyramids of Giza",
    coord: "29°58′45″N  31°08′03″E", particle: "Desert sand",
    tagline: "The last wonder still standing",
    text: "카이로 서쪽 사막 가장자리. 약 4,500년 전 세운 쿠푸왕 대피라미드(원래 높이 146.6m)는 고대 7대 불가사의 가운데 지금까지 남은 유일한 건축물이고, 그 앞을 스핑크스가 지킨다.",
  },
  france: {
    word: "France", city: "Paris", region: "Île-de-France, France", landmark: "Tour Eiffel",
    coord: "48°51′30″N  2°17′40″E", particle: "Rose petals",
    tagline: "Sparkling on the hour",
    text: "1889년 파리 만국박람회에 맞춰 세운 높이 330m 철탑. 7년마다 새로 칠하고, 해가 지면 매시 정각 5분 동안 전구 2만 개가 반짝인다.",
  },
  turkey: {
    word: "Türkiye", city: "Istanbul", region: "Fatih, Istanbul, Türkiye", landmark: "Blue Mosque",
    coord: "41°00′19″N  28°58′37″E", particle: "Butterflies",
    tagline: "Blue light under six minarets",
    text: "1617년 완공된 술탄 아흐메트 모스크. 안쪽 벽을 덮은 이즈니크 타일 2만여 장의 푸른빛 때문에 블루 모스크라 불리고, 첨탑 6개가 서 있다. 지금도 예배가 열린다.",
  },
  spain: {
    word: "Spain", city: "Barcelona", region: "Catalonia, Spain", landmark: "Sagrada Família",
    coord: "41°24′13″N  2°10′28″E", particle: "Stained glass",
    tagline: "Light through a forest of stone",
    text: "안토니 가우디가 1883년부터 설계를 맡은 성당. 2010년 축성됐고 지금도 공사 중이다. 동쪽 창은 파랑·초록, 서쪽 창은 주황·빨강 스테인드글라스라 해가 움직이면 실내 빛깔이 바뀌고, 나무처럼 갈라지는 기둥이 천장을 받친다.",
  },
  bolivia: {
    word: "Bolivia", city: "Uyuni", region: "Potosí, Bolivia", landmark: "Salar de Uyuni",
    coord: "20°08′02″S  67°29′21″W", particle: "Salt crystals",
    tagline: "The sky beneath your feet",
    text: "안데스 고원 해발 3,656m에 펼쳐진 넓이 10,582㎢의 세계 최대 소금 평원. 전체 높낮이 차이가 1m도 안 될 만큼 평평해서, 12월~4월 우기에 얕은 물이 고이면 하늘을 그대로 비추는 거울이 된다.",
  },
  taiwan: {
    word: "Taiwan", city: "Taipei", region: "Wanhua, Taipei, Taiwan", landmark: "Ximending",
    coord: "25°02′34″N  121°30′27″E", particle: "Neon rain",
    tagline: "Neon and red lanterns after the rain",
    text: "타이베이 완화구의 시먼딩은 1999년 대만에서 처음 생긴 보행자 거리로, 지금도 대만에서 가장 크다. 거리 입구의 붉은 벽돌 건물 시먼홍러우(西門紅樓)는 1908년 대만 최초의 공영 시장으로 지어졌다.",
  },
};

// 여행자에게 와닿는 정보: 현지 시간대, 가장 아름다운 순간, 스노우볼 속 상징물, 장면처럼 읽히는 이야기
const TRAVEL = {
  "japan": {
    "tz": "Asia/Tokyo",
    "best": "3월 말부터 4월 중순 사이 이른 아침에 가세요. 오후에는 구름이 산을 가리는 날이 많아요.",
    "symbol": "흔들면 벚꽃잎이 날려요.",
    "story": "벚꽃이 피는 4월 초 이른 아침, 아라쿠라야마 공원의 398개 계단을 오르면 숨이 찰 즈음 시야가 확 열립니다. 분홍 벚꽃과 붉은 5층탑 너머로 눈 덮인 후지산이 겹쳐 보여요. 바람이 한 번 불면 꽃잎이 산을 가로질러 흩날립니다."
  },
  "korea": {
    "tz": "Asia/Seoul",
    "best": "해가 진 직후, 도심에 불이 하나둘 켜질 때 올라가세요.",
    "symbol": "흔들면 불빛 알갱이가 떠올라요.",
    "story": "해가 넘어가면 서울 한가운데 남산 위 타워에 불이 들어옵니다. 산책로를 따라 천천히 오르면 발아래로 도심과 한강의 불빛이 번져 가고, 난간마다 걸린 사랑의 자물쇠가 바람에 달그락거려요."
  },
  "canada": {
    "tz": "America/Toronto",
    "best": "10월 초중순 해 질 녘에 가세요. 단풍이 가장 붉을 때예요.",
    "symbol": "흔들면 단풍잎이 떨어져요. 캐나다 국기에 그려진 잎이에요.",
    "story": "10월의 퀘벡은 도시 전체가 붉고 노랗게 물듭니다. 언덕 위 단풍나무 아래 앉아 강 쪽을 내려다보면, 금빛 노을 속에 샤토 프롱트낙의 녹색 구리 지붕이 빛을 받아요. 드라마 〈도깨비〉의 그 언덕이 바로 이 풍경입니다."
  },
  "australia": {
    "tz": "Australia/Sydney",
    "best": "해 질 녘 서큘러 키에서 보세요. 지붕 타일이 분홍빛으로 물들어요.",
    "symbol": "흔들면 물보라가 튀어 올라요.",
    "story": "1957년, 덴마크 건축가 예른 웃손의 스케치가 국제 공모에서 뽑혔습니다. 돛 모양 지붕은 너무 어려워 열두 번 넘게 설계를 고친 끝에, 1962년 모든 곡면을 반지름 75m짜리 구 하나에서 잘라내는 방법으로 풀었어요. 그 위를 105만 장이 넘는 흰 타일이 덮습니다. 바로 뒤로 강철 아치의 하버 브리지가 항구를 가로질러요."
  },
  "finland": {
    "tz": "Europe/Helsinki",
    "best": "9월 말~10월이나 2월 말~3월의 맑은 밤에 가세요. 오로라가 자주 뜨는 때예요.",
    "symbol": "흔들면 눈송이가 내려요.",
    "story": "산타클로스 마을 한가운데 그어진 흰 선을 한 발로 넘으면, 그 순간 북극권 안에 들어섭니다. 산타 우체국에서 엽서를 부치고 나오면 하늘에서 초록빛 오로라가 흔들리고, 발밑에서 눈이 뽀드득 울려요."
  },
  "china": {
    "tz": "Asia/Shanghai",
    "best": "10월 20일에서 11월 10일 무렵 오후에 가세요. 은행잎이 노랗게 물드는 때예요.",
    "symbol": "흔들면 은행잎이 흩날려요.",
    "story": "늦은 오후 북쪽 징산 공원 언덕에 오르면, 자금성의 노란 기와지붕이 남쪽으로 1km 가까이 이어집니다. 500년 가까이 황제의 궁궐이던 붉은 담장 사이로 은행잎이 쏟아지고, 해가 기울면 기와가 주황빛으로 바뀌어요."
  },
  "egypt": {
    "tz": "Africa/Cairo",
    "best": "한낮 더위를 피해 해 뜰 무렵이나 해 질 녘에 가세요.",
    "symbol": "흔들면 사막 모래가 일어요.",
    "story": "해가 지평선에 닿을 무렵 기자 고원에 서면, 4,500년 된 돌이 분홍빛에서 금빛으로 천천히 색을 바꿉니다. 사막 바람에 모래가 사르르 흩날리고, 스핑크스는 오늘도 같은 쪽을 바라보고 있어요."
  },
  "france": {
    "tz": "Europe/Paris",
    "best": "해가 진 뒤 매시 정각에 보세요. 5분 동안 반짝여요.",
    "symbol": "흔들면 장미 꽃잎이 날려요.",
    "story": "해가 지고 정각이 되면 철탑 전체가 5분 동안 2만 개의 전구로 반짝입니다. 트로카데로 광장 계단에 앉아 분수 너머로 그 순간을 기다리면, 주위 사람들이 동시에 작은 탄성을 지르는 소리가 들려요."
  },
  "turkey": {
    "tz": "Europe/Istanbul",
    "best": "저녁 기도가 끝나고 조명이 켜질 때 가세요. 예배 시간에는 관광객이 들어갈 수 없어요.",
    "symbol": "흔들면 나비가 날아올라요.",
    "story": "여섯 첨탑에서 기도 시간을 알리는 소리가 울려 퍼지면, 광장의 공기가 잠시 고요해집니다. 안으로 들어서면 2만여 장의 푸른 이즈니크 타일이 둥근 천장 아래서 은은하게 빛나고, 정원의 튤립 위로 나비가 날아올라요."
  },
  "spain": {
    "tz": "Europe/Madrid",
    "best": "늦은 오후에 가세요. 서쪽 창의 붉은 빛이 성당 안에 가득 찰 때예요.",
    "symbol": "흔들면 스테인드글라스 조각이 떨어져요.",
    "story": "오전에는 동쪽 창의 푸른빛이, 늦은 오후에는 서쪽 창의 붉은 빛이 성당 안을 채웁니다. 가우디는 기둥을 나무 모양으로 설계했어요. 기둥이 위에서 여러 갈래로 갈라져 45m 높이 천장을 받쳐요. 1882년에 공사를 시작했고 지금도 짓고 있어요."
  },
  "bolivia": {
    "tz": "America/La_Paz",
    "best": "12월~4월 우기의 해 뜰 무렵에 가세요. 물이 얕게 고이고 바람이 멎는 때예요.",
    "symbol": "흔들면 정육면체 소금 결정이 떠다녀요.",
    "story": "해 뜨기 전 차를 타고 하얀 평원 한가운데로 들어서면, 발목까지 고인 물에 하늘이 그대로 비칩니다. 바람이 멎는 순간 지평선이 사라지고 구름이 발아래로 흘러가요. 물이 빠진 자리에는 소금 껍질이 육각형으로 갈라져 지평선까지 이어집니다."
  },
  "taiwan": {
    "tz": "Asia/Taipei",
    "best": "비가 갠 주말 밤에 가세요. 거리가 사람으로 가득 차요.",
    "symbol": "흔들면 네온 색 빗방울이 떨어져요.",
    "story": "비가 그친 밤 시먼딩에 들어서면 머리 위로 분홍·하늘·호박빛 간판이 겹겹이 튀어나오고, 거리를 가로지른 줄마다 빨간 등이 흔들립니다. 젖은 아스팔트에 불빛이 길게 번지고, 노란 택시가 그 빛을 가르며 지나가요. 건물 끝에서 떨어지는 빗방울마저 네온 색으로 물듭니다."
  }
};

const TRAVEL_EN = {
  japan: {
    best: "Go early in the morning between late March and mid-April. By afternoon, clouds often cover the mountain.",
    symbol: "Shake it and cherry petals fly.",
    story: "On an early April morning, climb the 398 steps of Arakurayama Park and the view opens up just as you run out of breath. Pink blossoms and the red five-story pagoda stand in front of snow-capped Fuji. One gust of wind and the petals drift across the mountain.",
  },
  korea: {
    best: "Go up just after sunset, as the city lights come on.",
    symbol: "Shake it and specks of light drift up.",
    story: "When the sun goes down, the tower on Namsan in the middle of Seoul lights up. Walk the trail slowly to the top and the lights of downtown and the Han River spread out below, while love locks on every railing rattle in the wind.",
  },
  canada: {
    best: "Go at sunset in early to mid October, when the maples are reddest.",
    symbol: "Shake it and maple leaves fall. It is the leaf on Canada's flag.",
    story: "In October all of Québec turns red and gold. Sit under a maple on the hill and look toward the river: in the golden sunset, the green copper roofs of Château Frontenac catch the light. This is the same hillside seen in the drama Goblin.",
  },
  australia: {
    best: "Watch from Circular Quay at sunset, when the roof tiles turn pink.",
    symbol: "Shake it and sea spray flies up.",
    story: "In 1957 a sketch by Danish architect Jørn Utzon won an international competition. The sail-shaped roof was so hard to build that it was redesigned more than a dozen times, until in 1962 every curve was cut from one sphere with a 75 m radius. Over 1.05 million white tiles cover it. Right behind it, the steel arch of the Harbour Bridge crosses the harbour.",
  },
  finland: {
    best: "Go on a clear night in late September to October or late February to March, when auroras show up most often.",
    symbol: "Shake it and snow falls.",
    story: "Step over the white line in the middle of Santa Claus Village and you are inside the Arctic Circle. Mail a postcard at Santa's post office, walk back out, and green auroras sway overhead while the snow crunches underfoot.",
  },
  china: {
    best: "Go in the afternoon around October 20 to November 10, when the ginkgo leaves turn yellow.",
    symbol: "Shake it and ginkgo leaves scatter.",
    story: "Climb Jingshan Park to the north in the late afternoon and the yellow roof tiles of the Forbidden City run nearly a kilometre to the south. Ginkgo leaves pour between red walls that housed emperors for nearly 500 years, and the tiles turn orange as the sun drops.",
  },
  egypt: {
    best: "Go at sunrise or sunset to avoid the midday heat.",
    symbol: "Shake it and desert sand rises.",
    story: "As the sun touches the horizon on the Giza plateau, 4,500-year-old stone slowly turns from pink to gold. Desert wind lifts the sand, and the Sphinx keeps facing the same way it always has.",
  },
  france: {
    best: "Watch on the hour after dark. The tower sparkles for five minutes.",
    symbol: "Shake it and rose petals fly.",
    story: "After sunset, on the hour, the whole tower sparkles with 20,000 bulbs for five minutes. Sit on the steps of Trocadéro and wait beyond the fountains, and you will hear everyone around you gasp at once.",
  },
  turkey: {
    best: "Go after evening prayer when the lights come on. Visitors cannot enter during prayers.",
    symbol: "Shake it and butterflies take off.",
    story: "When the call to prayer rings from the six minarets, the square goes quiet for a moment. Inside, more than 20,000 blue İznik tiles glow softly under the domes, and butterflies rise over the tulips in the garden.",
  },
  spain: {
    best: "Go in the late afternoon, when the west windows fill the nave with red light.",
    symbol: "Shake it and pieces of stained glass fall.",
    story: "In the morning blue light from the east windows fills the basilica, and in the late afternoon red light from the west. Gaudí designed the columns as trees. Each one splits into branches near the top to hold a ceiling 45 m up. Work began in 1882 and is still going.",
  },
  bolivia: {
    best: "Go at sunrise in the December to April rainy season, when the water is shallow and the wind drops.",
    symbol: "Shake it and cube-shaped salt crystals drift.",
    story: "Drive into the middle of the white plain before dawn and ankle-deep water mirrors the sky. The moment the wind stops, the horizon disappears and clouds drift under your feet. Where the water has dried, the salt crust cracks into hexagons that run to the horizon.",
  },
  taiwan: {
    best: "Go on a weekend night after rain, when the street is packed.",
    symbol: "Shake it and neon-tinted raindrops fall.",
    story: "Walk into Ximending on a night after rain and pink, sky-blue and amber signs jut out overhead, while red lanterns sway on lines across the street. Light streaks across the wet asphalt and a yellow taxi cuts through it. Even the drops falling from the rooftops are tinted neon.",
  },
};

const pad = (n) => String(n).padStart(2, "0");

// 현지 시각: 1분마다 다시 씀
let clockId = null;
let clockTz = null;
function tickClock() {
  const el = document.querySelector(".meta-time");
  if (!el || !clockTz) return;
  try {
    el.textContent = new Intl.DateTimeFormat("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: clockTz }).format(new Date());
    // 현지 시각에 맞춰 배경 빛을 바꿈: 5~7시 새벽, 7~17시 낮, 17~19시 해 질 녘, 그 밖은 밤
    const parts = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: clockTz }).formatToParts(new Date());
    const h = Number(parts.find((p) => p.type === "hour")?.value) % 24 + Number(parts.find((p) => p.type === "minute")?.value) / 60;
    document.documentElement.dataset.daypart = h >= 5 && h < 7 ? "dawn" : h >= 7 && h < 17 ? "day" : h >= 17 && h < 19 ? "dusk" : "night";
  } catch {
    el.textContent = "";
  }
}

export function showSceneInfo(id, index, total) {
  const info = INFO[id];
  const place = PLACES[id];
  if (!info || !place) return;
  const root = document.documentElement;
  root.style.setProperty("--accent", place.color);

  const set = (sel, text) => {
    const el = document.querySelector(sel);
    if (el) el.textContent = text;
  };
  set(".edition-index", `N° ${pad(index + 1)} / ${pad(total)}`);
  set(".edition-coord", info.coord);
  set(".meta-index", pad(index + 1));
  set(".meta-total", `/ ${pad(total)}`);
  const travel = { ...(TRAVEL[id] || {}), ...(EN ? TRAVEL_EN[id] : {}) };
  // 띠 제목은 언제나 도시 이름, 랜드마크 이름은 자세히 보기를 열어야 나옴
  set(".meta-city", info.city);
  set(".sheet-title", info.landmark);
  set(".meta-tagline", info.tagline);
  set(".meta-text", travel.story || info.text);
  set(".meta-region", info.region);
  set(".meta-note", [travel.best, travel.symbol].filter(Boolean).join(" "));
  set(".meta-place", info.city);
  clockTz = travel.tz;
  tickClock();
  clearInterval(clockId);
  clockId = setInterval(tickClock, 30000);

  // 배경 필기체 지명은 살짝 사라졌다 바뀌어 나타남
  const ghost = document.querySelector(".ghost");
  if (ghost && ghost.textContent !== info.word) {
    ghost.classList.remove("ghost-in");
    void ghost.offsetWidth;
    ghost.textContent = info.word;
    ghost.classList.add("ghost-in");
  }
  fitGhost();
}

// 좁은 화면에서는 배경 필기체 지명이 화면 폭 안에 다 들어오도록 글씨 크기를 줄임
function fitGhost() {
  const ghost = document.querySelector(".ghost");
  if (!ghost) return;
  ghost.style.fontSize = "";
  // 필기체 머리글자의 꼬리(스워시)는 글자 상자 밖으로 삐져나와서 여유를 넉넉히 둠
  const room = window.innerWidth - 56;
  const width = ghost.scrollWidth;
  if (width > room) {
    const size = parseFloat(getComputedStyle(ghost).fontSize);
    ghost.style.fontSize = `${Math.floor((size * room) / width)}px`;
  }
}
window.addEventListener("resize", fitGhost);
document.fonts?.ready.then(fitGhost);

// 아래쪽에 천천히 흐르는 랜드마크 이름 띠. 끊김 없이 돌도록 같은 줄을 두 번 이어 붙임
export function fillTicker(ids) {
  const track = document.querySelector(".ticker-track");
  if (!track) return;
  const line = ids
    .map((id) => INFO[id]?.landmark)
    .filter(Boolean)
    .map((name) => `<span>${name}</span><i aria-hidden="true">·</i>`)
    .join("");
  track.innerHTML = line + line;
}

// 기본은 한 줄 카피와 현지 시각만. '자세히 보기'를 누르면 이야기와 여행 정보가 펼쳐짐.
// 좁은 화면에서는 현재 장면 카드 하나만 바텀 시트로 올라오고, 닫으면 스노우볼로 돌아옴
export function setupMetaToggle() {
  const meta = document.querySelector(".meta");
  const button = document.querySelector(".meta-toggle");
  const more = document.querySelector(".meta-more");
  if (!meta || !button || !more) return;
  const backdrop = document.createElement("div");
  backdrop.className = "sheet-backdrop";
  backdrop.hidden = true;
  document.body.append(backdrop);
  const narrow = () => window.matchMedia("(max-width: 1180px)").matches;
  let open = false;
  const apply = () => {
    meta.dataset.open = String(open);
    button.setAttribute("aria-expanded", String(open));
    button.querySelector(".meta-toggle-label").textContent = open ? tr("접기", "Less") : tr("자세히 보기", "More");
    const sheet = open && narrow();
    more.inert = !open;
    document.body.classList.toggle("sheet-open", sheet);
    backdrop.hidden = !sheet;
  };
  const close = () => {
    const wasSheet = document.body.classList.contains("sheet-open");
    open = false;
    apply();
    if (wasSheet && more.contains(document.activeElement)) button.focus({ preventScroll: true });
  };
  button.addEventListener("click", () => {
    open = !open;
    apply();
    if (open) typeOut(more.querySelector(".meta-text"));
    if (open && narrow()) more.querySelector(".sheet-grip")?.focus({ preventScroll: true });
  });
  backdrop.addEventListener("click", close);
  let drag = null;
  let dragged = false;
  more.querySelector(".sheet-grip")?.addEventListener("click", () => {
    if (!dragged) close();
    dragged = false;
  });
  more.addEventListener("pointerdown", (e) => {
    if (!document.body.classList.contains("sheet-open") || !e.target.closest(".sheet-grip, .sheet-title")) return;
    drag = { y: e.clientY, t: performance.now(), id: e.pointerId, dy: 0 };
    dragged = false;
    more.setPointerCapture(e.pointerId);
  });
  more.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag.dy = Math.max(0, e.clientY - drag.y);
    if (drag.dy < 6) return;
    more.style.transition = "none";
    more.style.transform = `translateY(${drag.dy}px)`;
  });
  const release = () => {
    if (!drag) return;
    const { dy, t } = drag;
    drag = null;
    more.style.transition = "";
    more.style.transform = "";
    if (dy < 6) return;
    dragged = true;
    if (dy > 90 || dy / (performance.now() - t) > 0.5) close();
  };
  more.addEventListener("pointerup", release);
  more.addEventListener("pointercancel", release);
  window.addEventListener("keydown", (e) => e.key === "Escape" && open && close());
  window.addEventListener("snowball:scene", () => narrow() && open && close());
  window.addEventListener("resize", apply);
  apply();
}

export function sceneInfo(id) {
  const info = INFO[id] || {};
  const travel = { ...(TRAVEL[id] || {}), ...(EN ? TRAVEL_EN[id] : {}) };
  return { ...info, ...travel, color: PLACES[id]?.color };
}
