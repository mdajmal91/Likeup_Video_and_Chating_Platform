import test from "node:test";
import assert from "node:assert/strict";
import { validateMongoUri } from "../config/db.js";

test("MongoDB URI validation requires a configured value", () => {
  assert.match(validateMongoUri(""), /not configured/);
});

test("MongoDB URI validation rejects unsupported schemes", () => {
  assert.match(validateMongoUri("https://example.test"), /mongodb:\/\//);
});

test("MongoDB URI validation accepts an Atlas SRV URI", () => {
  assert.equal(validateMongoUri("mongodb+srv://likeup-user:encoded%40pass@cluster.example.mongodb.net/likeup?retryWrites=true&w=majority"), "");
});

test("MongoDB URI validation accepts standard replica-set host lists", () => {
  assert.equal(validateMongoUri("mongodb://likeup-user:encoded%40pass@db-0.example.net:27017,db-1.example.net:27017/likeup?replicaSet=rs0"), "");
});

test("MongoDB SRV URIs cannot specify a port", () => {
  assert.match(validateMongoUri("mongodb+srv://likeup-user:pass@cluster.example.net:27017/likeup"), /must not specify a port/);
});
