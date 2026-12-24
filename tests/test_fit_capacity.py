import sys
import unittest
from pathlib import Path
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'python'))
from model import Design, fit_capacity, fit

class FitCapacityTests(unittest.TestCase):
    def test_prefix_repetition_does_not_increase_match_support(self):
        x=np.array([[0.,1.],[1.,0.],[2.,1.],[3.,0.]])
        groups=np.array([10,10,20,20]); params=18
        a=fit_capacity(x,groups,params)
        b=fit_capacity(np.repeat(x,8,axis=0),np.repeat(groups,8),params)
        self.assertEqual((a['training_rows'],b['training_rows']),(4,32))
        self.assertEqual((a['distinct_matches'],b['distinct_matches']),(2,2))
        self.assertEqual((a['input_rank_with_intercept'],b['input_rank_with_intercept']),(3,3))
        self.assertEqual(a['parameters_per_match'],9)
        self.assertEqual(a['parameters_per_match'],b['parameters_per_match'])
        self.assertTrue(b['parameter_count_at_least_match_count'])

    def test_actual_fit_emits_support_without_changing_predictions(self):
        x=np.array([[0.,1.],[1.,0.],[2.,1.],[3.,0.]])
        group=np.array([1,1,2,2]); design=Design('toy','linear',(0,1),19)
        state=fit(x,np.array([0,1,0,1]),np.ones(4),np.ones(4),group,design,epochs=2,batch=2)
        self.assertEqual(state[3]['fit_capacity']['trainable_parameters'],18)
        self.assertEqual(state[3]['fit_capacity']['distinct_matches'],2)
        self.assertEqual(state[3]['steps'],4)

    def test_invalid_group_cardinality_rejected(self):
        with self.assertRaises(ValueError):fit_capacity(np.ones((3,2)),np.array([1,2]),18)
