"""The PARTITION reduction, run: the planner fits the loads exactly when a partition exists."""

import random

import pytest

from bijli.optimize.np_hard import partition_brute_force, partition_day, partition_dp, plan_fits


@pytest.mark.parametrize("seed", range(40))
def test_planner_fits_exactly_when_a_partition_exists(seed):
    rng = random.Random(seed)
    numbers = [rng.randint(1, 12) for _ in range(rng.randint(2, 8))]
    brute, dp = partition_brute_force(numbers), partition_dp(numbers)
    fits, first = plan_fits(numbers)
    assert (brute is not None) == (dp is not None) == fits
    if fits:
        assert 2 * sum(numbers[i] for i in first) == sum(numbers)
        assert 2 * sum(numbers[i] for i in dp) == sum(numbers)


def test_odd_total_never_fits():
    assert plan_fits([1, 2, 4]) == (False, None)


def test_known_instance():
    numbers = [3, 1, 1, 2, 2, 1]
    fits, first = plan_fits(numbers)
    assert fits and sum(numbers[i] for i in first) == 5


def test_reduction_shape():
    day = partition_day([4, 5, 7])
    assert day.T == 2 and day.import_limit_kw == 8
    assert [load.power_kw for load in day.flexible] == [4, 5, 7]
    with pytest.raises(ValueError):
        partition_day([1, -2])


def test_branch_and_bound_agrees_on_the_reduction():
    for numbers in ([5, 5, 4, 3, 3], [7, 3, 2, 1, 1], [9, 1, 1]):
        assert plan_fits(numbers, "bnb")[0] == (partition_dp(numbers) is not None)
