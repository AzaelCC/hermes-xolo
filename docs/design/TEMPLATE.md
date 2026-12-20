# Design NNNN: <name>

- **Status:** Draft | Accepted | Implemented | Superseded by [NNNN](NNNN-name.md)
- **Feature issue:** #<n>
- **PRD:** [NNNN](../prd/NNNN-name.md), or n/a for infrastructure
- **Decisions:** ADRs this design depends on or introduces

Sections are numbered so tasks can point at them ("implement §4"). Once Implemented this document
is frozen; the current state of the system is in [ARCHITECTURE.md](../ARCHITECTURE.md).

## 1. Context and goals

What this design is for, what it must achieve, and what it deliberately leaves out.

## 2. Overview

The shape in one diagram or table: components, who calls whom, where state lives.

## 3. … one section per component or concern

For each: responsibilities, the interfaces other tasks rely on (named as they will be in code),
state and its transitions, threading, and what happens when things fail.

## N-3. Security and privacy

Secrets, trust boundaries, what is logged and what never is.

## N-2. Testing

How each part is tested, which fakes exist, what needs a device, a live service or a person to check.

## N-1. Alternatives considered

What else was on the table and why it lost.

## N. Open questions and task map

Questions a task may settle (and how it reports the answer), then which issue implements which
section.
