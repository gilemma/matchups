"""Plays any legal move."""

import random


def choose_move(state, legal_moves):
    return random.choice(legal_moves), "I picked this at random."
