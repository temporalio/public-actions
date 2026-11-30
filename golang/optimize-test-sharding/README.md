# optimize-test-sharding

Recalculates the salts that distribute Go tests across CI shards, from the test durations of recent successful runs, and can open a pull request with the result. It installs and runs [`optimize-test-sharding`](https://pkg.go.dev/go.temporal.io/testx/testshard/cmd/optimize-test-sharding) from [`go.temporal.io/testx`](https://pkg.go.dev/go.temporal.io/testx/testshard), which describes the `.github/test-shard.yml` manifest the salts live in and what the JUnit reports and artifact names must look like.

## Usage

```yaml
steps:
  - uses: actions/checkout@v4

  - uses: temporalio/public-actions/golang/optimize-test-sharding@main
    with:
      workflow: run-tests.yml
      create-pr: 'true'
      pr-auto-merge: squash
    env:
      GH_TOKEN: ${{ github.token }}
```

`GH_TOKEN` needs Actions read access to sample the runs, and, with `create-pr`, permission to push a branch and create pull requests. The action installs Go from the checkout's `go.mod` (see `go-version-file`) and updates the manifest in the checkout.

`action.yml` documents the inputs and outputs.

## Tests

```sh
bash golang/optimize-test-sharding/tests/optimize-test.sh
bash golang/optimize-test-sharding/tests/create-pr-test.sh
```
