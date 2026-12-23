'use strict';
const test = require('node:test'); const assert = require('node:assert');
const analytics = require('../src/analytics');
const { createApp } = require('../src/app');
function ball(seq, over, ballInOver, runs, extra={}) {
  return { matchId:'demo', seq, epoch:1, innings:1, over, ballInOver, battingTeam:'Chennai Kings',
    bowlingTeam:'Mumbai Stars', batter: extra.batter||'A', bowler:'X', runs,
    extra:null, wicket:!!extra.wicket, legal:true, timestamp:new Date().toISOString() };
}
test('v7 key moments: wicket, fifty, big over', () => {
  const balls=[]; let seq=0;
  for(let i=0;i<9;i++) balls.push(ball(++seq, Math.floor(i/6), i%6+1, 6)); // 54, fifty + big over
  balls.push(ball(++seq,1,4,0,{wicket:true,batter:'B'}));
  const km=analytics.keyMoments(balls);
  assert.ok(km.some(m=>m.type==='milestone')); assert.ok(km.some(m=>m.type==='wicket'));
  assert.ok(km.some(m=>m.type==='big-over'));
});
test('v7 matchup + pressure + ball impact', () => {
  const balls=[ball(1,0,1,4),ball(2,0,2,0),ball(3,0,3,6)];
  const mu=analytics.matchup(balls); assert.equal(mu.runs,10); assert.equal(mu.balls,3);
  const pr=analytics.pressure(balls); assert.ok(pr.score>=0&&pr.score<=100); assert.ok(pr.label);
  const mom=analytics.momentumSeries(balls); assert.ok('impact' in mom[mom.length-1]);
});
test('v7 fan poll endpoint', async () => {
  const { server, stop } = createApp({ dataFile:null });
  await new Promise(r=>server.listen(0,r));
  const base=`http://127.0.0.1:${server.address().port}`;
  try {
    let res=await fetch(base+'/api/matches/demo/poll'); assert.equal(res.status,200);
    const su=await (await fetch(base+'/api/auth/signup',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({email:'fan@v7.test',password:'secret123',name:'Fan'})})).json();
    res=await fetch(base+'/api/matches/demo/poll',{method:'POST',
      headers:{'Content-Type':'application/json',Authorization:`Bearer ${su.token}`},
      body:JSON.stringify({choice:'teamA'})});
    assert.equal(res.status,201);
    const data=await (await fetch(base+'/api/matches/demo/poll')).json();
    assert.equal(data.poll.tally.teamA,1);
    const ins=await (await fetch(base+'/api/matches/demo/insights')).json();
    assert.ok(Array.isArray(ins.keyMoments)); assert.ok(ins.pressure);
  } finally { stop(); server.close(); }
});
