// Stable API values and their display labels. Values are persisted; labels may change.
export const workOptions = [
  {value:'sowing',label:'播種'}, {value:'seedling',label:'育苗'},
  {value:'transplanting',label:'定植'}, {value:'watering',label:'水やり'},
  {value:'fertilizing',label:'施肥'}, {value:'pest_control',label:'防除'},
  {value:'weeding',label:'除草'}, {value:'harvesting',label:'収穫'},
  {value:'maintenance',label:'整備'}, {value:'other',label:'その他'},
];
export const locationKindOptions = [
  {value:'field',label:'畑'}, {value:'home',label:'自宅'},
  {value:'shed',label:'小屋'}, {value:'nursery',label:'育苗施設'}, {value:'other',label:'その他'},
];
export const weatherOptions = [
  {value:'sunny',label:'晴れ'}, {value:'cloudy',label:'曇り'},
  {value:'rainy',label:'雨'}, {value:'snowy',label:'雪'},
  {value:'foggy',label:'霧'}, {value:'other',label:'その他'},
];
export const materialCategoryOptions = [
  {value:'fertilizer',label:'肥料'}, {value:'pesticide',label:'農薬'},
  {value:'seedling',label:'種苗'}, {value:'other',label:'その他'},
];
export const optionLabel = (options, value) => options.find(option=>option.value===value)?.label ?? value;
