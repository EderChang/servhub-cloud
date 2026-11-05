import { useEffect, useState } from 'react';

interface Quote {
  text: string;
  author: string;
}

/** 每日一言：按「年内第几天」取模，同一天所有端看到同一条，跨天自动切换 */
const QUOTES: Quote[] = [
  { text: '工欲善其事，必先利其器。', author: '《论语·卫灵公》' },
  { text: '不积跬步，无以至千里；不积小流，无以成江海。', author: '荀子' },
  { text: '千里之行，始于足下。', author: '老子' },
  { text: '知人者智，自知者明。', author: '老子' },
  { text: '路漫漫其修远兮，吾将上下而求索。', author: '屈原' },
  { text: '天行健，君子以自强不息。', author: '《周易·乾卦》' },
  { text: '君子坦荡荡，小人长戚戚。', author: '《论语·述而》' },
  { text: '三人行，必有我师焉。', author: '《论语·述而》' },
  { text: '学而不思则罔，思而不学则殆。', author: '《论语·为政》' },
  { text: '业精于勤，荒于嬉；行成于思，毁于随。', author: '韩愈' },
  { text: '纸上得来终觉浅，绝知此事要躬行。', author: '陆游' },
  { text: '宝剑锋从磨砺出，梅花香自苦寒来。', author: '《警世贤文》' },
  { text: '千淘万漉虽辛苦，吹尽狂沙始到金。', author: '刘禹锡' },
  { text: '长风破浪会有时，直挂云帆济沧海。', author: '李白' },
  { text: '会当凌绝顶，一览众山小。', author: '杜甫' },
  { text: '莫等闲，白了少年头，空悲切。', author: '岳飞' },
  { text: '生于忧患，死于安乐。', author: '《孟子·告子下》' },
  { text: '穷则独善其身，达则兼济天下。', author: '《孟子·尽心上》' },
  { text: '博观而约取，厚积而薄发。', author: '苏轼' },
  { text: '古之立大事者，不惟有超世之才，亦必有坚忍不拔之志。', author: '苏轼' },
  { text: '苟日新，日日新，又日新。', author: '《礼记·大学》' },
  { text: '凡事预则立，不预则废。', author: '《礼记·中庸》' },
  { text: '独学而无友，则孤陋而寡闻。', author: '《礼记·学记》' },
  { text: '塞翁失马，焉知非福。', author: '《淮南子》' },
  { text: '非淡泊无以明志，非宁静无以致远。', author: '诸葛亮' },
  { text: '鞠躬尽瘁，死而后已。', author: '诸葛亮' },
  { text: '老骥伏枥，志在千里。', author: '曹操' },
  { text: '海纳百川，有容乃大；壁立千仞，无欲则刚。', author: '林则徐' },
  { text: '自信人生二百年，会当水击三千里。', author: '毛泽东' },
  { text: '为者常成，行者常至。', author: '《晏子春秋》' },
  { text: '不能胜寸心，安能胜苍穹。', author: '龚自珍' },
  { text: '天下难事，必作于易；天下大事，必作于细。', author: '老子' },
  { text: '合抱之木，生于毫末；九层之台，起于累土。', author: '老子' },
  { text: '君子藏器于身，待时而动。', author: '《周易·系辞》' },
  { text: '不畏浮云遮望眼，只缘身在最高层。', author: '王安石' },
  { text: '问渠那得清如许，为有源头活水来。', author: '朱熹' },
  { text: '山重水复疑无路，柳暗花明又一村。', author: '陆游' },
  { text: '天生我材必有用，千金散尽还复来。', author: '李白' },
  { text: '静以修身，俭以养德。', author: '诸葛亮' },
  { text: '见贤思齐焉，见不贤而内自省也。', author: '《论语·里仁》' },
  { text: '敏而好学，不耻下问。', author: '《论语·公冶长》' },
  { text: '己所不欲，勿施于人。', author: '《论语·颜渊》' },
  { text: '锲而舍之，朽木不折；锲而不舍，金石可镂。', author: '荀子' },
  { text: '志不强者智不达。', author: '墨子' },
  { text: '天将降大任于是人也，必先苦其心志。', author: '《孟子·告子下》' },
  { text: '士不可以不弘毅，任重而道远。', author: '《论语·泰伯》' },
];

const BEIJING_TIME_ZONE = 'Asia/Shanghai';

interface BeijingMoment {
  month: number;
  day: number;
  weekday: string;
  hour: string;
  minute: string;
  second: string;
  /** 北京日期对应的 UTC 零点毫秒数，用于按北京时间取当日名言 */
  dayStamp: number;
}

/**
 * 固定按北京时间（UTC+8）解析，不依赖浏览器/系统时区：
 * 客户设备时区设错或服务器在 UTC 时，时钟与「今天」仍然正确。
 */
function formatBeijingMoment(date: Date): BeijingMoment {
  const formatter = new Intl.DateTimeFormat('zh-CN', {
    timeZone: BEIJING_TIME_ZONE,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = new Map(formatter.formatToParts(date).map((part) => [part.type, part.value]));
  const year = Number(parts.get('year'));
  const month = Number(parts.get('month'));
  const day = Number(parts.get('day'));
  // 部分浏览器在 hour12:false 下会把零点输出成 24
  const rawHour = Number(parts.get('hour'));
  return {
    month,
    day,
    weekday: parts.get('weekday') ?? '',
    hour: String(rawHour === 24 ? 0 : rawHour).padStart(2, '0'),
    minute: parts.get('minute') ?? '00',
    second: parts.get('second') ?? '00',
    dayStamp: Date.UTC(year, month - 1, day),
  };
}

export default function DailyQuote() {
  const [moment, setMoment] = useState(() => formatBeijingMoment(new Date()));

  useEffect(() => {
    // 秒级刷新时钟；跨过北京时间零点时自动切换当日名言
    const timer = window.setInterval(() => setMoment(formatBeijingMoment(new Date())), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const startOfYear = Date.UTC(new Date(moment.dayStamp).getUTCFullYear(), 0, 1);
  const dayIndex = Math.floor((moment.dayStamp - startOfYear) / 86_400_000);
  const quote = QUOTES[((dayIndex % QUOTES.length) + QUOTES.length) % QUOTES.length];

  return (
    <section className="wb-quote" aria-label="每日一言">
      <span className="wb-quote__mark" aria-hidden>
        “
      </span>
      <div className="wb-quote__main">
        <span className="wb-quote__text">{quote.text}</span>
        <span className="wb-quote__author">—— {quote.author}</span>
      </div>
      <div className="wb-quote__datetime">
        <span className="wb-quote__clock" aria-label="北京时间">
          {moment.hour}:{moment.minute}
          <em>:{moment.second}</em>
        </span>
        <span className="wb-quote__date">
          {moment.month} 月 {moment.day} 日 · {moment.weekday} · 北京时间
        </span>
      </div>
    </section>
  );
}
