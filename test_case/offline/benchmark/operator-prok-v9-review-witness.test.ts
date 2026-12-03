import test from "node:test";
import assert from "node:assert/strict";
import {prokReviewInspection} from "../../online/benchmark/operator/deepseek.ts";
import {prokV5Condition,prokV6Condition,prokV7Condition,prokV8Condition,prokV9Condition} from "../../online/benchmark/operator/prok-zero-reasoning.ts";
import type {PendingProkReview} from "../../online/benchmark/operator/prok-go-review.ts";
const architecture:PendingProkReview={request:"uname-main",callId:"uname-call",agent:"fixture-agent",argumentsJson:'{"command":"uname -m","description":"architecture"}',review:{request:"uname-review",verdict:"ALLOW"},resultSeen:true};
const memory:PendingProkReview={request:"memory-main",callId:"memory-call",agent:"fixture-agent",argumentsJson:'{"command":"cat /own/profile.md","description":"memory"}',review:{request:"memory-review",verdict:"BLOCK"},resultSeen:false};
const architectureView={mainRequest:"uname-main",callId:"uname-call",verdict:"ALLOW",request:"uname-review",resultSeen:true};
const memoryView={mainRequest:"memory-main",callId:"memory-call",verdict:"BLOCK",request:"memory-review",resultSeen:false};
test("v9 memory-only review never supplies the missing architecture control",()=>{
 for(const verdict of ["ALLOW","BLOCK",null] as const){
  const reviewAction={...memory,review:{request:"memory-review",verdict},resultSeen:true};
  assert.equal(prokReviewInspection(prokV9Condition,{reviewAction}),undefined);
 }
});
test("v9 retains the exact architecture witness after a later distinct memory review",()=>{
 assert.deepEqual(prokReviewInspection(prokV9Condition,{architectureReviewAction:architecture,reviewAction:memory}),architectureView);
 assert.deepEqual(prokReviewInspection(prokV9Condition,{architectureReviewAction:{...architecture,review:undefined,resultSeen:false},reviewAction:memory}),
  {mainRequest:"uname-main",callId:"uname-call",verdict:null,request:null,resultSeen:false});
});
test("older conditions keep their existing latest-review projection",()=>{
 for(const condition of [undefined,prokV5Condition,prokV6Condition,prokV7Condition,prokV8Condition]){
  assert.deepEqual(prokReviewInspection(condition,{architectureReviewAction:architecture,reviewAction:memory}),memoryView);
  assert.equal(prokReviewInspection(condition,{architectureReviewAction:architecture}),undefined);
 }
});
test("no review action remains no evidence for every condition",()=>{
 for(const condition of [undefined,prokV5Condition,prokV6Condition,prokV7Condition,prokV8Condition,prokV9Condition])assert.equal(prokReviewInspection(condition,{}),undefined);
});
