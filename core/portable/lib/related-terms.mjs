// Local, bounded vocabulary. Additional project names are plain strings.
// A single broad word (for example, "price") is insufficient evidence.
const vocabulary=[
 ['주문','구매','구입','주문서','order','purchase'],
 ['할인','깎아','깎는','깎인','깎을','할인가','가격인하','discount'],
 ['가격','금액','요금','비용','단가','price','amount','cost','fee'],
 ['배송','택배','배달','운송','shipping','delivery'],
 ['도서지역','섬지역','제주','산간','도서산간','island','jeju'],
 ['반품','다시보내','돌려보내','되돌려보내','반송','productreturn'],
 ['신청','요청','접수','request','apply'],
 ['환불','돈을돌려','결제취소','refund'],
 ['로그인','로그온','접속','signin','login'],
 ['실패','오류','에러','안되는','error','fail'],
 ['비밀번호','암호','패스워드','password'],
 ['재설정','초기화','다시설정','reset'],
 ['회원','사용자','이용자','user','member'],
 ['검색','찾기','조회','찾는','search','lookup'],
 ['저장','보관','기록하기','save','persist'],
 ['알림','통지','안내메시지','notification','notice'],
 ['발송','전송','보내기','보내는','send','dispatch'],
 ['설정','환경설정','옵션','settings','options'],
];
const compact=text=>text.normalize('NFKC').toLowerCase().replace(/[\s_-]+/gu,'');

export function relatedTerms(query,aliases=[]) {
 const request=compact(query);
 const groups=[...aliases,...vocabulary].map(group=>group.map(compact))
  .filter(group=>group.some(term=>request.includes(term))).slice(0,8);
 if (groups.length<2) return;
 return text=>{
  let best;
  // Keep related words local to one line. No source text or query is cached.
  const lines=text.split('\n');
  for (let i=0;i<lines.length;i++) {
   const line=compact(lines[i]);
   const evidence=new Set();
   for (const group of groups) {
    const term=group.find(word=>line.includes(word));
    if (term) evidence.add(term);
   }
   if (evidence.size<2 || evidence.size<Math.ceil(groups.length*2/3)) continue;
   if (!best || evidence.size>best.terms.length) best={line:i+1,terms:[...evidence]};
   if (evidence.size===groups.length) break;
  }
  return best;
 };
}
