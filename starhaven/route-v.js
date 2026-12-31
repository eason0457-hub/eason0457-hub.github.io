const gallery=[[["frostgate", "冰冠天门", 0, -680, "X 0　Z -680", "贴近冰面沿蓝色引航线向北飞。五重冰拱一层层收拢，最后一颗星会悬在拱洞正中。"], ["orrery", "星轨仪", 665, -607, "X 665　Z -607", "从西北面向金色日轮靠近，先对齐两道倾斜的轨道，再绕到背后看铜柱和地上的环形台阶。"], ["cascade", "悬湖瀑城", 735, 24, "X 735　Z 24", "顺冰面飞向塔脚，沿十二道冰瀑中的一道拔高。翻过悬湖边沿时，中央高塔和十二座小塔会一起出现。"], ["harbour", "冬帆港", 631, 672, "X 631　Z 672", "在港湾北岸降到桅杆的高度，朝南穿过三艘冰封帆船。转身时把近处的帆索和远处的港灯重叠。"], ["choir", "圣咏长殿", 0, 716, "X 0　Z 716", "从红毯前慢慢升高。十五座阶梯状尖塔组成管风琴的音管，左右的低塔勾勒出第二条山脊。"], ["viaduct", "百拱灯桥", -661, 651, "X -661　Z 651", "沿冰湾从一侧掠过桥洞，升到桥上木屋的高度，回头看两排灯链在水面上方交错。"], ["canopy", "雪杉王庭", -720, -12, "X -720　Z -12", "沿着巨杉外露的树根向上飞，绕过十四间枝头小屋。跨过金色灯串后，再去追树梢的星。"], ["borough", "赤松钟镇", -604, -604, "X -604　Z -604", "落到两排小屋之间的石街。沿街灯向南走，再飞回屋顶高度，从另一侧看红顶主钟楼。"]], [["entry", "迎星台", 0, -93, "0　−5　−93", "出生后朝南看，天穹钟、树顶星和铁路桥在同一条轴线上。等远处的区块加载后，再稍稍抬起视角。"], ["north", "弯月雪橇", -40, -116, "1　32　−25", "飞到湖桥上空，转身朝北。月牙在三道彩色玻璃极光下，雪橇正从月弯里驶出。"], ["ridge", "山腰木屋", -75, -44, "−75　−24　−42", "由西岸街道北上，沿木阶转上山腰小径。往低处看可同时拍到三层屋顶、铜灯和峡口。"], ["bakehouse", "炉边书房", 53, -56, "53　−41　−56", "从东岸木阶到第一层平台，沿红毯进屋。两侧是木书架，窗边的金属框灯能照见壁炉里的红砖。"], ["railway", "雪邮高架桥", 24, -26, "0　−45　−42", "走到湖桥中段向东南望，红色火车停在两座山口之间。桥下的路可继续通向树下拱廊。"], ["tree", "星灯云杉", 0, 1, "0　−46　1", "走进四柱撑起的树下拱廊，看两条红毯在金色雪花中央相交。沿礼物往外走，抬头可见垂下的灯球。"], ["cave", "鲸歌冰窟", -21, 26, "0　−52　34", "从白石长阶旁的蓝色星门下到栈桥，沿左岸到前方石台。冰窟的小鲸和天上那头飞鲸都戴着金铃。"], ["hall", "星钟殿", 0, 72, "0　−32　60", "从树下向南上白石长阶。沿红毯走到管风琴前回头，吊灯与两排立柱会在拱顶下汇合。"], ["garden", "玻璃冬园", -44, 73, "−36　−32　73", "从钟殿西回廊转向南边的玻璃屋。在穹顶下绕着蓝色喷泉走一圈，隔着玻璃看雪线。"], ["steam", "圣诞邮车站", 49, 75, "74　−29　88", "从东回廊向南进站，沿站台看车厢和驾驶室。再从车尾绕过去，向西北看机车、烟囱和钟楼。"], ["leviathan", "云端引航鲸", 72, 2, "36　23　−52", "从山口上方朝东南飞近。沿蓝鲸的胸鳍向上看，背上的小礼拜堂、红围巾和尾鳍都能入镜。"], ["city", "天穹圣钟", 0, 39, "−41　26　−100", "飞回迎星台的西上方，向东南俯看，把主城、坡顶房屋与巨钟一同收入画面。钟面在主城南侧，图钉指向钟面中心。"]]];
const $=id=>document.getElementById(id);
function showMap(local){
 const stops=gallery[local], side=local?288:2080;
 $('far').setAttribute('aria-pressed',String(!local));
 $('town').setAttribute('aria-pressed',String(!!local));
 $('headline').textContent=local?'主城导览图':'全境飞行图';
 $('chart').src=$('maplink').href=local?'iii-atlas.jpg':'iii-region.jpg';
 $('chart').alt=local?'湖桥、圣诞树与钟殿的主城俯视图':'全境地形图，雪城在图中央';
 $('legend').textContent='正北朝上。点数字查看地标，点图片放大。'+(local?'图钉标出景物，X、Y、Z 坐标表示建议观景位置。高空位置需在创造模式下飞行。':'全境图标出地标中心的 X、Z 坐标。八景依次连成一圈，直线距离合计约 5,130 格。');
 $('pins').replaceChildren();$('labels').replaceChildren();
 const groups=['pins','labels'].map((id,k)=>stops.map(([src,name,x,z],i)=>{
   const b=document.createElement('button');
   b.type='button';b.textContent=k?name:String(i+1);
   b.setAttribute('aria-label',name);
   if(!k){
     b.className='pin';
     b.style.left=(50+100*x/side)+'%';b.style.top=(50+100*z/side)+'%';
   }
   b.addEventListener('click',()=>select(i));
   $(id).appendChild(b);return b;
 }));
 function select(i){
   const [src,name,x,z,coords,tip]=stops[i];
   $('spot').textContent=name;
   $('coords').textContent=coords.replace(/-/g,'−');
   $('tip').textContent=tip;
   $('photo').src=$('enlarge').href=(["hero", "workshop", "priorworkshop", "rose", "priorrose", "arcade", "moon", "lodge", "priorlodge", "frostgate", "orrery", "cascade", "harbour", "choir", "viaduct", "canopy", "borough", "entry", "leviathan", "city", "railway", "tree", "road", "north", "ridge", "cave", "garden", "steam", "bakehouse", "hall"].includes(src)?'v-':'iii-')+src+'.jpg';
   $('photo').alt='星泊湾 · '+name+'方块实景渲染';
   for(const buttons of groups)buttons.forEach((b,j)=>b.setAttribute('aria-pressed',String(i===j)));
 }
 select(0);
}
$('town').addEventListener('click',()=>showMap(1));
$('far').addEventListener('click',()=>showMap(0));
showMap(0);
