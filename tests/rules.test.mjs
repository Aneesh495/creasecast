import test from "node:test";
import assert from "node:assert/strict";
import { parseOvers, overs } from "../build/site/src/units.js";
import { validateDelivery, scoreDelivery } from "../build/site/src/delivery.js";
import { Session } from "../build/site/src/session.js";

export const config = (format = "t20i", limit = 120, method = "manual") => ({
  version: 1, profile: `icc-men-${format}-2026-10`, competition: "Example", venue: "Unknown",
  teams: [{name:"A", squad:[], eleven:[]}, {name:"B", squad:[], eleven:[]}],
  first: 0, limit, method, rating: "full-member", source: {kind:"worked-example",reference:"Rules fixture"}
});

const add = (s, event) => s.apply({ kind: "append", event });
const play = (s, count, bat = 0) => {
  for (let i = 0; i < count; i++) add(s, { type: "delivery", bat });
};

test("overs use integer legal balls", () => {
  for (let balls = 0; balls <= 300; balls++) assert.equal(parseOvers(overs(balls)), balls);
  assert.equal(parseOvers("12.4"), 76);
  assert.throws(() => parseOvers("12.6"));
  for (const balls of [59_994, 59_999, 60_000, 60_005, 75_321, 99_998, 99_999]) {
    assert.equal(parseOvers(overs(balls)), balls);
  }
  assert.throws(() => parseOvers("16666.4"), /Legal balls/);
  assert.throws(() => parseOvers("99999.5"), /Legal balls/);
});

test("extras and free hit rules", () => {
  assert.deepEqual(validateDelivery({ type:"delivery", bat:4, extras:{noBall:1} }, false),
    { total:5, bat:4, extras:{wide:0,noBall:1,bye:0,legBye:0,penalty:0}, wicket:false, legal:false });
  assert.throws(() => validateDelivery({ type:"delivery", bat:0, wicket:{kind:"lbw"} }, true), /free hit/);
  assert.equal(validateDelivery({type:"delivery",bat:0,extras:{wide:1},wicket:{kind:"stumped"}},false).wicket,true);
  assert.throws(() => validateDelivery({type:"delivery",bat:0,extras:{wide:1},wicket:{kind:"caught"}},false), /wide/);
  const s = new Session(config());
  add(s, {type:"start"});
  add(s, {type:"delivery",bat:1,extras:{noBall:1}});
  add(s, {type:"delivery",bat:0,extras:{wide:2}});
  assert.equal(s.current.innings[0].freeHit, true);
  play(s, 1);
  assert.deepEqual([s.current.innings[0].balls,s.current.innings[0].runs,s.current.innings[0].freeHit], [1,4,false]);
});

test("rain below minimum and observed stopped par have different outcomes", () => {
  const build = count => {
    const s = new Session(config("t20i",30));
    add(s, {type:"start"}); play(s,30,1); add(s,{type:"start"});
    play(s,count); return s;
  };
  const early = build(29);
  add(early,{type:"stop",reason:"Rain"});
  assert.equal(early.current.outcome.kind,"no result");
  const rain = new Session(config("t20i",120));
  add(rain,{type:"start"}); play(rain,120); add(rain,{type:"start"});
  play(rain,30);
  add(rain,{type:"stop",reason:"Rain"});
  assert.equal(rain.current.waiting,"stopped-par");
  add(rain,{type:"official",purpose:"stopped-par",value:0,source:"Scorer"});
  assert.equal(rain.current.outcome.kind,"tie");
});

test("draw, follow-on innings victory, and Test tie are distinct", () => {
  const testConfig = config("test",null);
  const follow = new Session(testConfig);
  add(follow,{type:"start"}); play(follow,200,1); add(follow,{type:"close",reason:"declared"});
  add(follow,{type:"start"}); add(follow,{type:"close",reason:"declared"}); add(follow,{type:"followOn"});
  add(follow,{type:"start"}); play(follow,100,1); add(follow,{type:"close",reason:"declared"});
  assert.deepEqual(follow.current.outcome,{kind:"win",winner:0,margin:100,unit:"innings and runs",via:"regulation"});

  const tied = new Session(testConfig);
  for (let innings = 0; innings < 3; innings++) {
    add(tied,{type:"start"}); play(tied,2,1); add(tied,{type:"close",reason:"declared"});
  }
  add(tied,{type:"start"});
  assert.throws(() => add(tied,{type:"close",reason:"forfeited"}),/final Test innings/);
  play(tied,2,1);
  assert.throws(() => add(tied,{type:"close",reason:"declared"}),/final Test innings/);
  for (let wicket=0; wicket<10; wicket++) add(tied,{type:"delivery",bat:0,wicket:{kind:"bowled"}});
  assert.equal(tied.current.outcome.kind,"tie");
  assert.deepEqual(tied.current.innings.map(innings => innings.side),[0,1,0,1]);

  const drawn = new Session(testConfig);
  add(drawn,{type:"start"}); play(drawn,2,1);
  add(drawn,{type:"clock",day:5,session:3,minutes:0,note:"Close of play"});
  add(drawn,{type:"stop",reason:"Time expired"});
  assert.equal(drawn.current.outcome.kind,"draw");
  assert.throws(() => add(drawn,{type:"start"}),/ended/);
});

test("regulation tie enters and can finish repeated Super Overs", () => {
  const s = new Session(config("t20i",30));
  add(s,{type:"start"}); play(s,30);
  add(s,{type:"start"}); play(s,30);
  assert.equal(s.current.waiting,"super-over");
  add(s,{type:"start"}); play(s,6);
  add(s,{type:"start"}); play(s,6);
  assert.equal(s.current.waiting,"super-over");
  add(s,{type:"start"}); play(s,6);
  add(s,{type:"start"}); play(s,1,1);
  assert.equal(s.current.outcome.via,"super over");
});

test("edits are transactional and recover identical prefixes", () => {
  const s = new Session(config());
  add(s,{type:"start"}); play(s,1,2);
  assert.throws(() => s.apply({kind:"remove",at:0,reason:"Missing innings"}),/Start an innings/);
  assert.equal(s.revision,2);
  s.apply({kind:"replace",at:1,reason:"Scorecard correction",event:{type:"delivery",bat:3}});
  assert.equal(s.frame(1).innings[0].runs,0);
  assert.equal(s.current.innings[0].runs,3);
  assert.deepEqual(Session.open(s.export()).current,s.current);
});

test("ICC fielding phases update immediately after a mid-over cut", async () => {
  const {fieldingPhase} = await import("../build/site/src/fielding.js");
  assert.deepEqual(fieldingPhase("ODI",192,51),{name:"Powerplay 2",maxOutside:4,endsAt:156});
  assert.deepEqual(fieldingPhase("ODI",132,113),{name:"Powerplay 3",maxOutside:5,endsAt:132});
  assert.deepEqual(fieldingPhase("T20I",42,12),{name:"Powerplay",maxOutside:2,endsAt:13});
  assert.equal(fieldingPhase("T20I",42,13).maxOutside,5);
});

test("a split over is charged to both bowlers and restricts the next over", () => {
  const s = new Session(config());
  add(s,{type:"start"});
  add(s,{type:"delivery",bat:0,bowler:"First"});
  assert.throws(() => add(s,{type:"delivery",bat:0,bowler:"Relief"}),/mid-over/);
  add(s,{type:"bowlerChange",reason:"Umpire authorized replacement"});
  for (let i=0;i<5;i++) add(s,{type:"delivery",bat:0,bowler:"Relief"});
  assert.deepEqual(s.current.innings[0].oversCharged,{First:1,Relief:1});
  assert.throws(() => add(s,{type:"delivery",bat:0,bowler:"First"}),/consecutive/);
});

test("World Cup reserve day restores only cuts before play actually resumed", () => {
  for (const playedAfterCut of [false,true]) {
    const s = new Session({...config(),profile:"icc-t20-wc-2026-semifinal",groupWinner:0});
    add(s,{type:"start"}); play(s,54,1);
    add(s,{type:"cut",limit:102,end:false,note:"Reduced to 17 overs"});
    if (playedAfterCut) play(s,6);
    add(s,{type:"reserve",reason:"Appendix G scorer decision"});
    assert.equal(s.current.innings[0].limit,playedAfterCut ? 102 : 120);
    assert.throws(() => add(s,{type:"reserve",reason:"Third day"}),/unused reserve/);
  }
});

test("World Cup knockout minimum and advancement remain distinct from result", () => {
  const s = new Session({...config(),profile:"icc-t20-wc-2026-semifinal",groupWinner:1});
  add(s,{type:"start"}); play(s,120,1); add(s,{type:"start"});
  play(s,59);
  add(s,{type:"stop",reason:"Reserve day cutoff"});
  assert.equal(s.current.outcome.kind,"no result");
  assert.deepEqual(s.current.competitionResult,{kind:"advances",side:1});
  assert.throws(() => new Session({...config("t20i",42),profile:"icc-t20-wc-2026-final"}),/60 to 120/);
});

test("checkpoint replay preserves edited suffixes across storage intervals", () => {
  const s = new Session(config("test",null));
  add(s,{type:"start"}); play(s,150,1);
  s.apply({kind:"replace",at:63,reason:"Score correction",event:{type:"delivery",bat:3}});
  s.apply({kind:"remove",at:95,reason:"Duplicate manual entry"});
  assert.equal(s.corrections,2);
  assert.equal(s.frame(63).innings[0].runs,62);
  assert.equal(s.frame(64).innings[0].runs,65);
  assert.equal(s.frame(96).innings[0].runs,97);
  for (const index of [0,1,31,32,33,63,64,65,95,96,97,150]) {
    assert.deepEqual(Session.open(s.export()).frame(index),s.frame(index));
  }
});

test("October 2026 women's playing conditions use their own fielding limits", async () => {
  const {fieldingPhase} = await import("../build/site/src/fielding.js");
  assert.deepEqual(fieldingPhase("ODI",132,23,"women"),{name:"Powerplay",maxOutside:2,endsAt:24});
  assert.deepEqual(fieldingPhase("ODI",132,24,"women"),{name:"Post-powerplay",maxOutside:4,endsAt:132});
  assert.equal(fieldingPhase("ODI",168,51,"women").maxOutside,4);
  assert.equal(fieldingPhase("ODI",300,246,"women").maxOutside,4);
  assert.equal(fieldingPhase("T20I",42,12,"women").maxOutside,2);
  assert.equal(fieldingPhase("T20I",42,13,"women").maxOutside,4);
  assert.equal(fieldingPhase("T20I",42,13,"men").maxOutside,5);
  const base = {...config("odi",300,"standard"), profile:"icc-women-odi-2026-10"};
  assert.throws(() => new Session(base), /G50 = 200/);
  assert.equal(new Session({...base,rating:"other-icc"}).current.profile.chaseMinimum,120);
});

test("women's Tests enforce the agreed schedule and its follow-on threshold", () => {
  for (const days of [4,5]) {
    const s = new Session({...config("test",null),profile:`icc-women-test-${days}d-2026-10`});
    add(s,{type:"start"}); play(s,150,1); add(s,{type:"close",reason:"declared"});
    add(s,{type:"start"}); add(s,{type:"close",reason:"forfeited"});
    if (days === 4) {
      add(s,{type:"followOn"});
      assert.equal(s.current.followOn,true);
      assert.throws(() => add(s,{type:"clock",day:5,session:1,minutes:0,note:"Past schedule"}),/Test day/);
    } else {
      assert.throws(() => add(s,{type:"followOn"}),/200 runs/);
    }
  }
});

test("late lineups are visible only after their sourced event and validate earlier named players", () => {
  const s = new Session(config());
  const xi = Array.from({length:11},(_,i) => `Batter ${i+1}`);
  add(s,{type:"start"});
  add(s,{type:"delivery",bat:1,batter:xi[0],nonStriker:xi[1],bowler:"First bowler"});
  assert.throws(() => add(s,{type:"lineup",side:0,eleven:xi.slice(1).concat("Replacement"),source:"Team sheet"}),/conflicts/);
  add(s,{type:"lineup",side:0,eleven:xi,source:"Team sheet"});
  assert.deepEqual(s.frame(2).teams[0].eleven,[]);
  assert.equal(s.frame(2).lineupSources[0],null);
  assert.deepEqual(s.frame(3).lineupSources[0],{event:3,source:"Team sheet"});
  assert.throws(() => add(s,{type:"lineup",side:0,eleven:xi,source:"Second sheet"}),/already confirmed/);
  assert.throws(() => add(s,{type:"delivery",bat:1,batter:"Unlisted player",bowler:"First bowler"}),/unavailable/);
  assert.deepEqual(Session.open(s.export()).current,s.current);
});

test("direct delivery scoring leaves the innings unchanged if bowler validation rejects a wicket", () => {
  const s = new Session(config());
  add(s,{type:"start"});
  add(s,{type:"delivery",bat:0,batter:"A1",nonStriker:"A2",bowler:"First"});
  const innings = structuredClone(s.current.innings[0]);
  const before = structuredClone(innings);
  const wicket = {type:"delivery",bat:0,batter:"A1",nonStriker:"A2",bowler:"Relief",wicket:{kind:"bowled",player:"A1"}};
  assert.throws(() => scoreDelivery(innings,wicket,[],[]), /mid-over/);
  assert.deepEqual(innings,before);
  scoreDelivery(innings,{...wicket,bowler:"First"},[],[]);
  assert.deepEqual(innings.outs,["A1"]);
  assert.equal(innings.wickets,1);
  assert.equal(innings.balls,before.balls+1);
});
